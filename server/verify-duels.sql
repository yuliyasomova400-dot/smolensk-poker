-- Fixtures live only inside this rollback block. No logins, messages or persistent accounts.
do $test$
declare
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
 rid uuid; token uuid; code8 text; snap jsonb; moved uuid; bad boolean;
begin
 begin
  insert into auth.users(id,raw_user_meta_data) select u,jsonb_build_object('nickname','Тест'||left(u::text,8),'test_player',true) from unnest(array[a,b,c]) u;
  perform set_config('request.jwt.claim.sub',a::text,true);
  set local role authenticated;
  rid:=public.poker_create_duel('Проверка','50/100',10000);
  snap:=public.poker_snapshot(rid);
  token:=(snap->>'invite')::uuid;
  code8:=snap->'room'->>'code';
  if token is null or code8 is null then raise exception 'Missing invitation'; end if;
  perform set_config('request.jwt.claim.sub',b::text,true);
  if exists(select from public.poker_rooms where id=rid) or exists(select from public.poker_players where room_id=rid)
  then raise exception 'Private list exposed';end if;
  bad:=false;
  begin perform public.poker_join(code8);exception when raise_exception then bad:=true;end;
  if not bad then raise exception 'Code accepted'; end if;
  bad:=false;
  begin perform public.poker_join_duel(token,'Тест'||left(a::text,8));exception when raise_exception then bad:=true;end;
  if not bad then raise exception 'Duplicate accepted';end if;
  moved:=public.poker_join_duel(token,'Друг');
  snap:=public.poker_snapshot(rid);
  if moved is distinct from rid or jsonb_array_length(snap->'players')<>2 or snap->>'invite' is not null
  then raise exception 'Guest state'; end if;
  bad:=false;
  begin perform public.poker_manage(rid,'close',null);exception when raise_exception then bad:=true;end;
  if not bad then raise exception 'Guest closed room';end if;
  perform set_config('request.jwt.claim.sub',c::text,true);
  bad:=false;
  begin perform public.poker_join_duel(token,null);exception when raise_exception then bad:=true;end;
  if not bad then raise exception 'Third seat admitted';end if;
  perform set_config('request.jwt.claim.sub',a::text,true);
  perform public.poker_manage(rid,'kick',b);
  perform set_config('request.jwt.claim.sub',b::text,true);
  bad:=false;
  begin perform public.poker_join_duel(token,null);exception when raise_exception then bad:=true;end;
  if not bad then raise exception 'Revoked link accepted';end if;
  perform set_config('request.jwt.claim.sub',a::text,true);
  token:=public.poker_manage(rid,'rotate',null);
  perform set_config('request.jwt.claim.sub',c::text,true);
  perform public.poker_join_duel(token,null);
  reset role;
  update public.poker_rooms set waiting_since=now()-interval '90 seconds' where id=rid;
  update public.poker_players set last_seen=now()-interval '61 seconds' where room_id=rid and user_id=c;
  perform private.expire_seats();
  if (select count(*) from public.poker_players where room_id=rid)<>1 then raise exception 'Expired seat retained';end if;
  set local role authenticated;
  perform public.poker_join_duel(token,null);
  perform public.poker_ready(rid,true);
  perform set_config('request.jwt.claim.sub',a::text,true);
  perform public.poker_ready(rid,true);
  snap:=public.poker_snapshot(rid);
  if snap->>'street'<>'preflop' then raise exception 'No heads up';end if;
  bad:=false;
  begin perform public.poker_manage(rid,'kick',c);exception when raise_exception then bad:=true;end;
  if not bad then raise exception 'Mid-hand kick';end if;
  reset role;
  update public.poker_players set last_seen=now()-interval '90 seconds' where room_id=rid;
  perform private.expire_seats();
  if (select count(*) from public.poker_players where room_id=rid)<>2 then raise exception 'Lost active player';end if;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',(case when (snap->>'acting')::integer=4 then a else c end)::text,true);
  perform public.poker_action(rid,'fold',0,(snap->>'version')::integer,gen_random_uuid());
  snap:=public.poker_snapshot(rid);
  if snap->>'street'<>'finished' or (select sum(chips) from public.poker_players where room_id=rid)<>20000
  then raise exception 'Settlement failed';end if;
  perform set_config('request.jwt.claim.sub',a::text,true);
  rid:=public.poker_create_duel('Закрыть','25/50',5000);
  perform public.poker_manage(rid,'close',null);
  if exists(select from public.poker_rooms where id=rid) then raise exception 'Closed table visible';end if;
  reset role;
  raise exception using errcode='ZT001',message='Rollback fixtures';
 exception when sqlstate 'ZT001' then null;
 end;
 if exists(select from auth.users where id in (a,b,c)) then raise exception 'Test cleanup failed';end if;
end $test$;
