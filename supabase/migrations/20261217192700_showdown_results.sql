CREATE OR REPLACE FUNCTION public.poker_snapshot(p_room uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare g private.games;r public.poker_rooms;players jsonb;pot integer;reveal boolean;contributions jsonb;
begin
 perform 1 from public.poker_rooms where id=p_room for update;
 if not exists(select 1 from public.poker_players where room_id=p_room and user_id=auth.uid()) then raise exception 'Место освобождено или стол закрыт. Вернитесь в комнаты';end if;
 update public.poker_players set last_seen=clock_timestamp() where room_id=p_room and user_id=auth.uid();
 perform private.start_hand(p_room);
 perform private.tick_room(p_room);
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
 select jsonb_agg(jsonb_build_object('id',p.user_id,'seat',p.seat,'chips',p.chips,'ready',p.ready,'connected',p.last_seen>now()-interval '15 seconds',
 'name',p.display_name,'avatar',f.avatar,'folded',coalesce(h.folded,false),'bet',coalesce(h.bet,0),'inHand',h.user_id is not null,
 'canRaise',not coalesce(h.acted,false) or g.current_bet-coalesce(h.acted_bet,0)>=g.min_raise,
 'cards',case when p.user_id=auth.uid() or (reveal and not h.folded) then private.card_labels(h.cards) else '[]'::jsonb end) order by p.seat)
 into players from public.poker_players p join public.poker_profiles f on f.id=p.user_id left join private.hands h using(room_id,user_id) where p.room_id=p_room;
 return jsonb_build_object('room',to_jsonb(r),'invite',case when r.is_private and r.owner_id=auth.uid() then (select invite from private.duels where room_id=r.id) end,'reserved',exists(select 1 from private.duels where room_id=r.id and guest is not null),'me',auth.uid(),'players',players,'version',g.version,'street',g.street,'button',g.button_seat,
 'acting',g.acting_seat,'bet',g.current_bet,'minRaise',g.min_raise,'board',private.card_labels(g.board),'deadline',g.deadline,'serverNow',clock_timestamp(),
 'pot',case when g.street='finished' then 0 else pot end,'contributions',coalesce(contributions,'[]'::jsonb),'paidPot',g.paid_pot,'payouts',g.payouts,'showdown',g.showdown);
end $function$;
