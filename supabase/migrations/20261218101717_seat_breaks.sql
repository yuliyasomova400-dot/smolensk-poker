-- Room-level serialization is shared with the existing action and clock RPCs.
alter table public.poker_players
 add column seat_mode text not null default 'active' check(seat_mode in ('active','away','offline','watch','skip')),
 add column pending_mode text check(pending_mode in ('away','watch','skip','leave')),
 add column away_until timestamptz,
 add column bank_seconds integer not null default 30,
 add column missed_turns integer not null default 0,
 add column played_count integer not null default 0,
 add column owes_blind boolean not null default false,
 add column idle_since timestamptz default clock_timestamp();
alter table private.games
 add column resume_at timestamptz,
 add column clock_mode text not null default 'normal',
 add column bank_start timestamptz;

create or replace function private.sweep_seats(rid uuid) returns void
language plpgsql set search_path='' as $$
begin
 -- A live hand always settles before a participant can lose their seat.
 update public.poker_players p set seat_mode='offline',ready=false,away_until=p.last_seen+interval '5 minutes'
 where p.room_id=rid and p.seat_mode='active' and p.last_seen<clock_timestamp()-interval '8 seconds'
 and not exists(select 1 from private.games g join private.hands h using(room_id)
    where g.room_id=rid and g.street not in ('waiting','finished') and h.user_id=p.user_id);
 delete from public.poker_players p where p.room_id=rid
 and (p.away_until<=clock_timestamp() or (p.seat_mode='active' and not p.ready and p.idle_since<=clock_timestamp()-interval '5 minutes'))
 and not exists(select 1 from private.games g join private.hands h using(room_id)
    where g.room_id=rid and g.street not in ('waiting','finished') and h.user_id=p.user_id);
end $$;
revoke all on function private.sweep_seats(uuid) from public,anon,authenticated;

create or replace function private.expire_seats() returns void language plpgsql security definer set search_path='' as $$
declare rid uuid;
begin
 for rid in select r.id from public.poker_rooms r where not r.closed and exists(
   select 1 from public.poker_players p where p.room_id=r.id and (
     p.away_until<=now() or (p.seat_mode='active' and (p.last_seen<now()-interval '8 seconds'
       or (not p.ready and p.idle_since<=now()-interval '5 minutes')))))
 for update skip locked loop
  perform private.sweep_seats(rid);
 end loop;
end $$;

create or replace function private.seat_control(p_room uuid,p_op text,p_version integer) returns void
language plpgsql security definer set search_path='' as $$
declare p public.poker_players;g private.games; playing boolean;
begin
 perform 1 from public.poker_rooms where id=p_room and not closed for update;
 if not found or auth.uid() is null then raise exception 'Стол недоступен';end if;
 perform private.sweep_seats(p_room);
 select * into p from public.poker_players where room_id=p_room and user_id=auth.uid();
 if not found then raise exception 'Место освобождено';end if;
 select * into g from private.games where room_id=p_room;
 playing:=g.street not in ('waiting','finished');
 if p_op='bank' then
   if g.acting_seat is distinct from p.seat or g.version is distinct from p_version or g.clock_mode<>'normal'
      or g.deadline<=clock_timestamp() or p.bank_seconds<=0 then raise exception 'Запас времени недоступен';end if;
   update private.games set bank_start=deadline,deadline=deadline+make_interval(secs=>p.bank_seconds),clock_mode='bank' where room_id=p_room;
   return;
 elsif p_op='return' then
   if p.seat_mode='active' and p.pending_mode is null then return;end if;
   update public.poker_players set seat_mode='active',pending_mode=null,away_until=null,
     ready=chips>0,last_seen=clock_timestamp(),missed_turns=0,idle_since=clock_timestamp()
     where room_id=p_room and user_id=p.user_id;
   if not playing then
     update private.games set resume_at=clock_timestamp()+interval '5 seconds' where room_id=p_room;
   end if;
 elsif p_op in ('away','watch','skip','leave') then
   if p_op='skip' and (select count(*) from public.poker_players where room_id=p_room and chips>0 and seat_mode='active' and pending_mode is null)<3
     then raise exception 'Для пропуска нужны трое игроков';end if;
   if playing and exists(select 1 from private.hands where room_id=p_room and user_id=p.user_id) then
     update public.poker_players set pending_mode=p_op where room_id=p_room and user_id=p.user_id;
   elsif p_op='leave' then
     delete from public.poker_players where room_id=p_room and user_id=p.user_id;
   else
     update public.poker_players set seat_mode=p_op,ready=false,away_until=coalesce(away_until,clock_timestamp()+interval '5 minutes'),
      pending_mode=null where room_id=p_room and user_id=p.user_id;
   end if;
 else raise exception 'Недоступное действие';end if;
end $$;
revoke all on function private.seat_control(uuid,text,integer) from public,anon;
grant execute on function private.seat_control(uuid,text,integer) to authenticated;
create function public.poker_seat(p_room uuid,p_op text,p_version integer)
returns void language sql security invoker set search_path='' as $$
 select private.seat_control(p_room,p_op,p_version);
$$;
revoke all on function public.poker_seat(uuid,text,integer) from public,anon;
grant execute on function public.poker_seat(uuid,text,integer) to authenticated;

CREATE OR REPLACE FUNCTION private.start_hand(rid uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare g private.games;r public.poker_rooms;deck integer[];s integer;sb integer;bb integer;btn integer;n integer;h record;cost integer;offset_n integer:=1;
begin
 select * into r from public.poker_rooms where id=rid;
 select * into g from private.games where room_id=rid;
 if g.street not in('waiting','finished') or g.resume_at>clock_timestamp() or r.closed then return;end if;
 perform private.sweep_seats(rid);
 select count(*) into n from public.poker_players where room_id=rid and chips>0 and seat_mode='active';
 if n<2 and exists(select 1 from public.poker_players where room_id=rid and seat_mode='skip') then
   update public.poker_players set seat_mode='active',ready=true,away_until=null where room_id=rid and seat_mode='skip';
   return;
 end if;
 if n<2 or exists(select 1 from public.poker_players where room_id=rid and chips>0 and seat_mode='active' and (not ready or last_seen<now()-interval '8 seconds')) then return;end if;
 select seat into btn from public.poker_players where room_id=rid and chips>0 and seat_mode='active' order by (seat-g.button_seat+5)%6 limit 1;
 select seat into sb from public.poker_players where room_id=rid and chips>0 and seat_mode='active' order by (seat-btn+5)%6 limit 1;
 if n=2 then sb:=btn;end if;
 select seat into bb from public.poker_players where room_id=rid and chips>0 and seat_mode='active' order by (seat-sb+5)%6 limit 1;
 -- Record a missed big blind when the blind passes an absent seat.
 update public.poker_players set owes_blind=true where room_id=rid and seat_mode<>'active'
   and chips>0 and (seat-sb+5)%6 < (bb-sb+5)%6;
 select array_agg(c order by extensions.gen_random_bytes(16)) into deck from generate_series(0,51)c;
 delete from private.hands where room_id=rid;
 for h in select * from public.poker_players where room_id=rid and chips>0 and seat_mode='active' order by (seat-btn+5)%6 loop
  insert into private.hands(room_id,user_id,seat,cards) values(rid,h.user_id,h.seat,array[deck[offset_n],deck[offset_n+n]]);
  offset_n:=offset_n+1;
 end loop;
 update private.games set street='preflop',button_seat=btn,board='{}',deck=deck[2*n+1:52],version=version+1,
 current_bet=split_part(r.blinds,'/',2)::int,min_raise=split_part(r.blinds,'/',2)::int,
 resume_at=null,payouts='[]',showdown='[]',paid_pot=0 where room_id=rid;
 for h in select * from public.poker_players where room_id=rid and seat_mode='active' and chips>0 and (seat in(sb,bb) or owes_blind) loop
  cost:=least(h.chips,case when h.seat=sb and not h.owes_blind then split_part(r.blinds,'/',1)::int else split_part(r.blinds,'/',2)::int end);
  update public.poker_players set chips=chips-cost where room_id=rid and user_id=h.user_id;
  update private.hands set bet=cost,committed=cost where room_id=rid and user_id=h.user_id;
 end loop;
 update public.poker_players set owes_blind=false,played_count=played_count+1,
   bank_seconds=least(30,bank_seconds+case when (played_count+1)%10=0 then 5 else 0 end)
   where room_id=rid and seat_mode='active' and ready;
 update public.poker_rooms set status='playing',hand_number=hand_number+1 where id=rid;
 perform private.progress(rid,bb);
end $function$
;

CREATE OR REPLACE FUNCTION private.settle(rid uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare g private.games; h record; level integer; previous integer:=0; amount integer; winners integer[]; best integer[]; score integer[];
 evals jsonb:='[]'; payouts jsonb:='[]';w integer; share integer; remainder integer; total integer;
begin
 select * into g from private.games where room_id=rid;
 select coalesce(sum(committed),0) into total from private.hands where room_id=rid;
 for h in select * from private.hands where room_id=rid and not folded loop
  evals:=evals||jsonb_build_array(jsonb_build_object('seat',h.seat)||case when cardinality(g.board)=5 then private.best7(h.cards||g.board) else jsonb_build_object('score',jsonb_build_array(0),'cards','[]'::jsonb,'combination','Без вскрытия') end);
 end loop;
 for level in select distinct committed from private.hands where room_id=rid and committed>0 order by committed loop
  select (level-previous)*count(*) into amount from private.hands where room_id=rid and committed>=level;
  best:='{}';winners:='{}';
  for h in select * from private.hands where room_id=rid and not folded and committed>=level loop
   select array(select jsonb_array_elements_text(x->'score')::int) into score from jsonb_array_elements(evals)x where (x->>'seat')::int=h.seat;
   if score>best then best:=score;winners:=array[h.seat];elsif score=best then winners:=array_append(winners,h.seat);end if;
  end loop;
  -- An unmatched upper layer is returned to contributors, never awarded to an ineligible player.
  if cardinality(winners)=0 then select array_agg(seat) into winners from private.hands where room_id=rid and committed>=level;end if;
  share:=amount/cardinality(winners);remainder:=amount%cardinality(winners);
  for w in select n from unnest(winners)n order by (n-g.button_seat+5)%6 loop
   update public.poker_players set chips=chips+share+case when remainder>0 then 1 else 0 end where room_id=rid and seat=w;
   payouts:=payouts||jsonb_build_array(jsonb_build_object('seat',w,'amount',share+case when remainder>0 then 1 else 0 end));
   remainder:=greatest(0,remainder-1);
  end loop;
  previous:=level;
 end loop;
 update private.games set street='finished',resume_at=clock_timestamp()+interval '5 seconds',clock_mode='normal',bank_start=null,acting_seat=null,deadline=null,paid_pot=total,payouts=payouts,showdown=evals,version=version+1 where room_id=rid;
 update public.poker_rooms set status='waiting' where id=rid;
 -- A one-hand skip expires only after a hand the player did not play.
 update public.poker_players set seat_mode='active',ready=chips>0,away_until=null
 where room_id=rid and seat_mode='skip';
 delete from public.poker_players where room_id=rid and pending_mode='leave';
 update public.poker_players p set
  seat_mode=coalesce(pending_mode,'active'),ready=(pending_mode is null and chips>0),
  away_until=case when pending_mode is not null then
    (case when last_seen<clock_timestamp()-interval '8 seconds' then last_seen else clock_timestamp() end)+interval '5 minutes' end,
  pending_mode=null,idle_since=clock_timestamp()
 where p.room_id=rid and exists(select 1 from private.hands x where x.room_id=rid and x.user_id=p.user_id);
 perform private.sweep_seats(rid);
end $function$
;

CREATE OR REPLACE FUNCTION private.progress(rid uuid, after_seat integer)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare g private.games;n integer;actor integer;need integer;drawable integer;newstreet text;
begin
 select * into g from private.games where room_id=rid;
 select count(*) into n from private.hands where room_id=rid and not folded;
 if n<=1 then perform private.settle(rid);return;end if;
 select count(*) into drawable from private.hands h join public.poker_players p using(room_id,user_id) where h.room_id=rid and not h.folded and p.chips>0;
 select h.seat into actor from private.hands h join public.poker_players p using(room_id,user_id)
 where h.room_id=rid and not h.folded and p.chips>0 and
 (h.bet<g.current_bet or (not h.acted and drawable>1)) order by (h.seat-after_seat+5)%6 limit 1;
 if actor is not null then
  update private.games set acting_seat=actor,clock_mode='normal',bank_start=null,deadline=clock_timestamp()+interval '15 seconds' where room_id=rid;return;
 end if;
 if g.street='river' then
  update private.games set street='showdown',acting_seat=null,clock_mode='normal',bank_start=null,deadline=clock_timestamp()+interval '4 seconds' where room_id=rid;return;
 end if;
 newstreet:=case g.street when 'preflop' then 'flop' when 'flop' then 'turn' else 'river' end;
 need:=case when newstreet='flop' then 3 else 1 end;
 -- Burn one card, then deal the next street. Never send the remaining deck to clients.
 update private.games set street=newstreet,board=board||deck[2:need+1],deck=deck[need+2:cardinality(deck)],current_bet=0,
 min_raise=(select split_part(blinds,'/',2)::int from public.poker_rooms where id=rid),acting_seat=null,clock_mode='normal',bank_start=null,
 deadline=clock_timestamp()+interval '2 seconds',version=version+1 where room_id=rid;
 update private.hands set bet=0,acted=false,acted_bet=0 where room_id=rid;
 -- A brief street display also handles all-in runouts without skipping directly to the result.
end $function$
;

CREATE OR REPLACE FUNCTION private.tick_room(rid uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare g private.games;p public.poker_players;due boolean;
begin
 select * into g from private.games where room_id=rid;
 if g.deadline is null or g.deadline>clock_timestamp() then return;end if;
 if g.street='showdown' then perform private.settle(rid);
 elsif g.acting_seat is null then perform private.progress(rid,g.button_seat);
 else
  select * into p from public.poker_players where room_id=rid and seat=g.acting_seat;
  if g.clock_mode<>'reconnect' and p.last_seen<clock_timestamp()-interval '6 seconds' then
    if g.clock_mode='bank' then update public.poker_players set bank_seconds=0 where room_id=rid and seat=p.seat;end if;
    update private.games set clock_mode='reconnect',bank_start=null,deadline=clock_timestamp()+interval '30 seconds' where room_id=rid;
    return;
  end if;
  select bet<g.current_bet into due from private.hands where room_id=rid and seat=p.seat;
  update public.poker_players set missed_turns=missed_turns+1,
    bank_seconds=case when g.clock_mode='bank' then 0 else bank_seconds end,
    pending_mode=case when pending_mode is null and (missed_turns>=1 or g.clock_mode='reconnect') then 'away' else pending_mode end
    where room_id=rid and seat=p.seat;
  perform private.apply_action(rid,p.user_id,case when due then 'fold' else 'check' end,0);
 end if;
end $function$
;

CREATE OR REPLACE FUNCTION public.poker_action(p_room uuid, p_action text, p_amount integer, p_version integer, p_request uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if auth.uid() is null then raise exception 'Нужно войти';end if;
 if p_room is null or p_request is null or p_version is null or p_action is null or p_action not in('fold','check','call','raise','all_in') then raise exception 'Некорректный запрос';end if;
 perform 1 from public.poker_rooms where id=p_room for update;
 if exists(select 1 from private.requests where room_id=p_room and request_id=p_request and user_id=auth.uid()) then return;end if;
 if (select deadline<=clock_timestamp() from private.games where room_id=p_room) then raise exception 'Время хода истекло';end if;
 if (select version from private.games where room_id=p_room)<>p_version then raise exception 'Ход уже изменился. Обновляем стол';end if;
 if not exists(select 1 from private.games g join public.poker_players p on p.room_id=g.room_id and p.seat=g.acting_seat
   where g.room_id=p_room and p.user_id=auth.uid() and p.seat_mode='active') then raise exception 'Сейчас не ваш ход';end if;
 update public.poker_players p set bank_seconds=greatest(0,p.bank_seconds-coalesce(ceil(extract(epoch from clock_timestamp()-g.bank_start))::integer,0))
   from private.games g where p.room_id=p_room and g.room_id=p_room and p.user_id=auth.uid() and g.bank_start<=clock_timestamp();
 update public.poker_players set missed_turns=0,last_seen=clock_timestamp() where room_id=p_room and user_id=auth.uid();
 perform private.apply_action(p_room,auth.uid(),p_action,p_amount);
 insert into private.requests values(p_room,p_request,auth.uid());
end $function$
;

CREATE OR REPLACE FUNCTION public.poker_ready(p_room uuid, p_ready boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 perform 1 from public.poker_rooms where id=p_room for update;
 if not exists(select 1 from public.poker_players where room_id=p_room and user_id=auth.uid()) then raise exception 'Вы не за столом';end if;
 if (select street from private.games where room_id=p_room) not in('waiting','finished') then raise exception 'Раздача уже идёт';end if;
 if exists(select 1 from public.poker_players where room_id=p_room and user_id=auth.uid() and seat_mode<>'active') then raise exception 'Сначала вернитесь за стол';end if;
 update public.poker_players set idle_since=clock_timestamp(),ready=p_ready,last_seen=now() where room_id=p_room and user_id=auth.uid();
 perform private.start_hand(p_room);
end $function$
;

CREATE OR REPLACE FUNCTION public.poker_join(p_code text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.poker_rooms; s integer;
begin
 select * into r from public.poker_rooms where code=upper(trim(p_code)) for update;
 if not found or not private.visible_table(r.id) then raise exception 'Стол недоступен. Проверьте приглашение.';end if;
 perform private.sweep_seats(r.id);
 if exists(select 1 from public.poker_players where room_id=r.id and user_id=auth.uid()) then
    update public.poker_players set last_seen=clock_timestamp() where room_id=r.id and user_id=auth.uid();
    return r.id;
 end if;
 if r.status<>'waiting' then raise exception 'Дождитесь завершения раздачи';end if;
 perform private.ensure_profile();
 if r.is_private then
    s:=case when auth.uid()=r.owner_id then 4 else 1 end;
 else
    select n into s from generate_series(1,6)n where not exists(select 1 from public.poker_players where room_id=r.id and seat=n) order by n limit 1;
 end if;
 if s is null then raise exception 'Все места заняты';end if;
 insert into public.poker_players(room_id,user_id,seat,chips) values(r.id,auth.uid(),s,r.starting_stack);
 return r.id;
end $function$
;

CREATE OR REPLACE FUNCTION public.poker_snapshot(p_room uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare g private.games;r public.poker_rooms;players jsonb;pot integer;reveal boolean;contributions jsonb;
begin
 perform 1 from public.poker_rooms where id=p_room for update;
 perform private.sweep_seats(p_room);
 if not exists(select 1 from public.poker_players where room_id=p_room and user_id=auth.uid()) then raise exception 'Место освобождено или стол закрыт. Вернитесь в комнаты';end if;
 perform private.tick_room(p_room);
 if not exists(select 1 from public.poker_players where room_id=p_room and user_id=auth.uid()) then
   return jsonb_build_object('left',true);
 end if;
 update public.poker_players set last_seen=clock_timestamp() where room_id=p_room and user_id=auth.uid();
 perform private.start_hand(p_room);
 select * into r from public.poker_rooms where id=p_room;
 select * into g from private.games where room_id=p_room;
 select coalesce(sum(committed),0) into pot from private.hands where room_id=p_room;
 -- Never expose opponents while a player can still call, fold or raise.
 select count(*) > 1 and g.acting_seat is null and (
   (g.street in ('showdown','finished') and cardinality(g.board)=5)
   or (g.street in ('flop','turn','river') and count(*) filter (where p.chips>0)<=1)
 ) into reveal
 from private.hands h join public.poker_players p using(room_id,user_id)
 where h.room_id=p_room and not h.folded;

 -- Contributions must include seats that left after settlement.
 if g.street='finished' then
   select jsonb_agg(jsonb_build_object('seat',seat,'amount',committed) order by seat)
   into contributions from private.hands where room_id=p_room;
 end if;
 select jsonb_agg(jsonb_build_object('id',p.user_id,'seat',p.seat,'chips',p.chips,'ready',p.ready,'connected',p.last_seen>now()-interval '8 seconds',
 'lagging',p.last_seen<clock_timestamp()-interval '4 seconds',
 'mode',p.seat_mode,'pending',p.pending_mode,'awayUntil',p.away_until,'bank',p.bank_seconds,'owesBlind',p.owes_blind,
 'name',p.display_name,'avatar',f.avatar,'folded',coalesce(h.folded,false),'bet',coalesce(h.bet,0),'inHand',h.user_id is not null,
 'canRaise',not coalesce(h.acted,false) or g.current_bet-coalesce(h.acted_bet,0)>=g.min_raise,
 'cards',case when p.user_id=auth.uid() or (reveal and not h.folded) then private.card_labels(h.cards) else '[]'::jsonb end) order by p.seat)
 into players from public.poker_players p join public.poker_profiles f on f.id=p.user_id left join private.hands h using(room_id,user_id) where p.room_id=p_room;
 return jsonb_build_object('room',to_jsonb(r),'invite',case when r.is_private and r.owner_id=auth.uid() then (select invite from private.duels where room_id=r.id) end,'reserved',exists(select 1 from private.duels where room_id=r.id and guest is not null),'me',auth.uid(),'players',players,'version',g.version,'street',g.street,'button',g.button_seat,
 'acting',g.acting_seat,'bet',g.current_bet,'minRaise',g.min_raise,'board',private.card_labels(g.board),'deadline',g.deadline,'resumeAt',g.resume_at,'clockMode',g.clock_mode,'bankStart',g.bank_start,'serverNow',clock_timestamp(),
 'pot',case when g.street='finished' then 0 else pot end,'contributions',coalesce(contributions,'[]'::jsonb),'paidPot',g.paid_pot,'payouts',g.payouts,'showdown',g.showdown);
end $function$
;
