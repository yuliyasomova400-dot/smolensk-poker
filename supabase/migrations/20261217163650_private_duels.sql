-- Compatibility: existing rooms remain public. Secrets never enter room rows or snapshots.
alter table public.poker_rooms
  add column is_private boolean not null default false,
  add column closed boolean not null default false,
  add column waiting_since timestamptz not null default now();
alter table public.poker_players add column display_name text;
update public.poker_players p set display_name=f.nickname from public.poker_profiles f where f.id=p.user_id;
alter table public.poker_players alter column display_name set not null;

create table private.duels (
  room_id uuid primary key references public.poker_rooms(id),
  invite uuid not null unique default gen_random_uuid(),
  guest uuid,
  host_name text not null,
  guest_name text
);
create table private.excluded (
  room_id uuid references public.poker_rooms(id),
  player uuid not null,
  primary key(room_id,player)
);
alter table private.duels enable row level security;
alter table private.excluded enable row level security;
revoke all on private.duels, private.excluded from public, anon, authenticated;

-- One access predicate for both tables, including the nested lobby query.
create function private.visible_table(rid uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists (
   select 1 from public.poker_rooms r left join private.duels d on d.room_id=r.id
   where r.id=rid and not r.closed
   and (not r.is_private or r.owner_id=auth.uid() or d.guest=auth.uid())
   and not exists(select 1 from private.excluded x where x.room_id=rid and x.player=auth.uid())
 );
$$;
revoke all on function private.visible_table(uuid) from public,anon;
grant execute on function private.visible_table(uuid) to authenticated;
alter policy room_list on public.poker_rooms using (private.visible_table(id));
alter policy seat_list on public.poker_players using (private.visible_table(room_id));

create function private.name_key(n text) returns text language sql immutable set search_path='' as $$
 select lower(translate(regexp_replace(n,'[[:space:][:cntrl:]]','','g'),
 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ','абвгдеёжзийклмнопрстуфхцчшщъыьэюя'));
$$;

-- Freeze display names per seat. All joining paths lock the room before inserting.
create function private.check_seat() returns trigger language plpgsql set search_path='' as $$
declare r public.poker_rooms; d private.duels;
begin
 select * into strict r from public.poker_rooms where id=new.room_id for update;
 if r.closed or new.user_id is distinct from auth.uid() or not private.visible_table(r.id)
 then raise exception 'Стол недоступен'; end if;
 if r.is_private then
   select * into strict d from private.duels where room_id=r.id;
   new.display_name:=case when new.user_id=r.owner_id then d.host_name else d.guest_name end;
 else
   select nickname into new.display_name from public.poker_profiles where id=new.user_id;
 end if;
 if coalesce(private.name_key(new.display_name),'')='' then raise exception 'Введите имя';end if;
 if exists(select 1 from public.poker_players where room_id=r.id and private.name_key(display_name)=private.name_key(new.display_name))
 then raise exception 'Имя за столом занято. Выберите другое имя.'; end if;
 return new;
end $$;
create trigger check_poker_seat before insert on public.poker_players for each row execute function private.check_seat();

-- Keep the existing public RPC for open tables and previously admitted players.
create or replace function public.poker_join(p_code text) returns uuid
language plpgsql security definer set search_path='' as $$
declare r public.poker_rooms; s integer;
begin
 select * into r from public.poker_rooms where code=upper(trim(p_code)) for update;
 if not found or not private.visible_table(r.id) then raise exception 'Стол недоступен. Проверьте приглашение.';end if;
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
end $$;

create function private.create_duel(p_name text,p_blinds text,p_stack integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare rid uuid;
begin
 if auth.uid() is null then raise exception 'Нужно войти';end if;
 rid:=public.poker_create(p_name,p_blinds,p_stack);
 insert into private.duels(room_id,host_name)
 select rid,display_name from public.poker_players where room_id=rid and user_id=auth.uid();
 update public.poker_rooms set is_private=true where id=rid;
 return rid;
end $$;

create function private.join_duel(p_invite uuid,p_alias text) returns uuid
language plpgsql security definer set search_path='' as $$
declare r public.poker_rooms; d private.duels; n text;
begin
 if auth.uid() is null then raise exception 'Нужно войти';end if;
 select t.* into r from public.poker_rooms t join private.duels v on v.room_id=t.id
 where v.invite=p_invite and not t.closed for update of t;
 if not found then raise exception 'Приглашение недействительно';end if;
 select * into d from private.duels where room_id=r.id;
 if d.invite is distinct from p_invite or exists(select 1 from private.excluded where room_id=r.id and player=auth.uid())
 then raise exception 'Приглашение недействительно';end if;
 if auth.uid()<>r.owner_id then
   if d.guest is not null and d.guest<>auth.uid() then raise exception 'Приглашение уже использовано';end if;
   if d.guest is null then
     perform private.ensure_profile();
     select left(coalesce(nullif(trim(p_alias),''),nickname),24) into n from public.poker_profiles where id=auth.uid();
     if private.name_key(n)=private.name_key(d.host_name) then raise exception 'Имя за столом занято. Выберите другое имя.';end if;
     update private.duels set guest=auth.uid(), guest_name=n where room_id=r.id;
   end if;
 end if;
 return public.poker_join(r.code);
end $$;

create function private.manage_table(p_room uuid,p_op text,p_player uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare r public.poker_rooms; key_id uuid;
begin
 select * into r from public.poker_rooms where id=p_room and not closed for update;
 if not found or auth.uid() is null or auth.uid()<>r.owner_id then raise exception 'Только создатель стола';end if;
 if r.status<>'waiting' then raise exception 'Дождитесь завершения раздачи';end if;
 if p_op='close' then
   update public.poker_rooms set closed=true where id=p_room;
   delete from public.poker_players where room_id=p_room;
   delete from private.duels where room_id=p_room;
   return null;
 elsif p_op='kick' then
   if p_player is null or p_player=r.owner_id or not exists(select 1 from public.poker_players where room_id=p_room and user_id=p_player)
   then raise exception 'Игрок не найден';end if;
   insert into private.excluded(room_id,player) values(p_room,p_player);
   delete from public.poker_players where room_id=p_room and user_id=p_player;
 elsif p_op='rotate' and r.is_private then
   if exists(select 1 from public.poker_players where room_id=p_room and user_id<>r.owner_id)
   then raise exception 'Сначала исключите гостя';end if;
 else raise exception 'Недоступное действие';
 end if;
 update private.duels set guest=null,guest_name=null,invite=gen_random_uuid() where room_id=p_room returning invite into key_id;
 update public.poker_players set ready=false where room_id=p_room;
 return key_id;
end $$;

create function public.poker_create_duel(p_name text,p_blinds text,p_stack integer) returns uuid
language sql security invoker set search_path='' as $$
 select private.create_duel(p_name,p_blinds,p_stack);
$$;
revoke all on function private.create_duel(text,text,integer),public.poker_create_duel(text,text,integer) from public,anon;
grant execute on function private.create_duel(text,text,integer),public.poker_create_duel(text,text,integer) to authenticated;

create function public.poker_join_duel(p_invite uuid,p_alias text) returns uuid
language sql security invoker set search_path='' as $$
 select private.join_duel(p_invite,p_alias);
$$;
revoke all on function private.join_duel(uuid,text),public.poker_join_duel(uuid,text) from public,anon;
grant execute on function private.join_duel(uuid,text),public.poker_join_duel(uuid,text) to authenticated;

create function public.poker_manage(p_room uuid,p_op text,p_player uuid) returns uuid
language sql security invoker set search_path='' as $$
 select private.manage_table(p_room,p_op,p_player);
$$;
revoke all on function private.manage_table(uuid,text,uuid),public.poker_manage(uuid,text,uuid) from public,anon;
grant execute on function private.manage_table(uuid,text,uuid),public.poker_manage(uuid,text,uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.poker_snapshot(p_room uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare g private.games;r public.poker_rooms;players jsonb;pot integer;
begin
 perform 1 from public.poker_rooms where id=p_room for update;
 if not exists(select 1 from public.poker_players where room_id=p_room and user_id=auth.uid()) then raise exception 'Место освобождено или стол закрыт. Вернитесь в комнаты';end if;
 update public.poker_players set last_seen=clock_timestamp() where room_id=p_room and user_id=auth.uid();
 perform private.start_hand(p_room);
 perform private.tick_room(p_room);
 select * into r from public.poker_rooms where id=p_room;
 select * into g from private.games where room_id=p_room;
 select coalesce(sum(committed),0) into pot from private.hands where room_id=p_room;
 select jsonb_agg(jsonb_build_object('id',p.user_id,'seat',p.seat,'chips',p.chips,'ready',p.ready,'connected',p.last_seen>now()-interval '15 seconds',
 'name',p.display_name,'avatar',f.avatar,'folded',coalesce(h.folded,false),'bet',coalesce(h.bet,0),'inHand',h.user_id is not null,
 'canRaise',not coalesce(h.acted,false) or g.current_bet-coalesce(h.acted_bet,0)>=g.min_raise,
 'cards',case when p.user_id=auth.uid() or (g.street='finished' and cardinality(g.board)=5 and not h.folded) then private.card_labels(h.cards) else '[]'::jsonb end) order by p.seat)
 into players from public.poker_players p join public.poker_profiles f on f.id=p.user_id left join private.hands h using(room_id,user_id) where p.room_id=p_room;
 return jsonb_build_object('room',to_jsonb(r),'invite',case when r.is_private and r.owner_id=auth.uid() then (select invite from private.duels where room_id=r.id) end,'reserved',exists(select 1 from private.duels where room_id=r.id and guest is not null),'me',auth.uid(),'players',players,'version',g.version,'street',g.street,'button',g.button_seat,
 'acting',g.acting_seat,'bet',g.current_bet,'minRaise',g.min_raise,'board',private.card_labels(g.board),'deadline',g.deadline,'serverNow',clock_timestamp(),
 'pot',case when g.street='finished' then 0 else pot end,'paidPot',g.paid_pot,'payouts',g.payouts,'showdown',g.showdown);
end $function$;

-- Start a fresh grace period after every hand, even if a player lost signal mid-hand.
create function private.mark_waiting() returns trigger language plpgsql set search_path='' as $$
begin
 if new.status='waiting' and old.status<>'waiting' then new.waiting_since:=clock_timestamp();end if;
 return new;
end $$;
create trigger poker_waiting before update of status on public.poker_rooms for each row execute function private.mark_waiting();

create index poker_last_seen on public.poker_players(last_seen);
create function private.expire_seats() returns void language plpgsql security definer set search_path='' as $$
declare rid uuid; cutoff timestamptz:=clock_timestamp()-interval '60 seconds';
begin
 for rid in select r.id from public.poker_rooms r
     where not r.closed and r.status='waiting' and r.waiting_since<=cutoff
     and exists(select 1 from public.poker_players p where p.room_id=r.id and p.last_seen<=cutoff)
     limit 100 for update skip locked
 loop
   delete from public.poker_players where room_id=rid and last_seen<=cutoff;
   if found then update public.poker_players set ready=false where room_id=rid;end if;
 end loop;
end $$;
revoke all on function private.expire_seats(),private.mark_waiting(),private.name_key(text),private.check_seat() from public,anon,authenticated;
select cron.schedule('poker-idle-seats','1 second','select private.expire_seats()');
