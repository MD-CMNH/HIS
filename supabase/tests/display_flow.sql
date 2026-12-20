-- Screen devices: the display role reads no clinical table, the board
-- returns numbers only, kiosk check-in needs ID + birth year, does not leak
-- names, reuses an open visit, and locks after repeated misses.
-- Run after migrations + seed.sql.
\set ON_ERROR_STOP 1
\set QUIET 1

begin;

insert into auth.users (id, email) values
 ('10000000-0000-4000-8000-000000000001','admin@test'),('10000000-0000-4000-8000-000000000002','recep@test'),
 ('10000000-0000-4000-8000-000000000003','nurse@test'),('10000000-0000-4000-8000-000000000006','tv@test'),
 ('10000000-0000-4000-8000-000000000007','porter@test'),('10000000-0000-4000-8000-000000000009','tv2@test');
insert into public.clinics (id, name) values ('00000000-0000-4000-8000-000000000002', 'คลินิกอื่น');
insert into public.staff (user_id, clinic_id, role, display_name) values
 ('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','admin','ผู้ดูแลระบบ'),
 ('10000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','reception','จนท.เวชระเบียน'),
 ('10000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000001','nurse','พยาบาล ก.'),
 ('10000000-0000-4000-8000-000000000006','00000000-0000-4000-8000-000000000001','display','จอหน้าห้องรอ'),
 ('10000000-0000-4000-8000-000000000007','00000000-0000-4000-8000-000000000001','porter','เปล ก.'),
 ('10000000-0000-4000-8000-000000000009','00000000-0000-4000-8000-000000000002','display','จอคลินิกอื่น');

create function pg_temp.as_user(n int) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-00000000000' || n, false); end $$;
create function pg_temp.must_fail(q text, pat text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if sqlerrm not like pat then raise exception 'wrong error for [%]: %', q, sqlerrm; end if;
    raise notice 'PASS blocked: %', left(sqlerrm, 90); return;
  end;
  raise exception 'FAIL: should have been rejected: %', q;
end $$;
create function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if not ok then raise exception 'FAIL: %', label; end if; raise notice 'PASS %', label; end $$;
grant execute on all functions in schema pg_temp to authenticated;

-- a patient already in today's queue, opened by reception
set role authenticated;
select pg_temp.as_user(2);
create temp table opened as select * from public.open_visit('00000000-0000-4000-8000-000000000101', 'A');
reset role;
grant select on opened to authenticated;
set role authenticated;

-- 1. display device reads nothing clinical
select pg_temp.as_user(6);
select pg_temp.check((select count(*) from public.patients) = 0, 'display cannot read patients');
select pg_temp.check((select count(*) from public.visits) = 0, 'display cannot read visits');
select pg_temp.check((select count(*) from public.queue_today) = 0, 'display cannot read queue_today');
select pg_temp.check((select count(*) from public.line_messages) = 0, 'display cannot read LINE messages');
select pg_temp.check((select count(*) from public.porter_jobs) = 0, 'display cannot read porter jobs');
select pg_temp.check((select count(*) from public.appointments) = 0, 'display cannot read appointments');
select pg_temp.check((select count(*) from public.staff) = 1, 'display reads only its own staff row');
select pg_temp.must_fail($$select public.open_visit('00000000-0000-4000-8000-000000000102', 'A')$$, '%ไม่มีสิทธิ์%');
select pg_temp.check((select count(*) from public.visits where true) = 0
  and not exists (select 1 from public.staff where role <> 'display'), 'display sees no other staff');

-- 2. board: numbers only, own clinic
select pg_temp.check(public.display_board() ->> 'clinic' = 'Chiangmai Masterpeace Neuro Clinic', 'board shows clinic name');
select pg_temp.check(exists (select 1 from jsonb_array_elements(public.display_board() -> 'rows') r
                             where r ->> 'queue_no' = (select queue_no from opened)), 'board lists the open visit');
select pg_temp.check(not exists (select 1 from jsonb_array_elements(public.display_board() -> 'rows') r, jsonb_object_keys(r) k
                                 where k not in ('id','queue_no','status','called_at','ahead')), 'board rows carry no patient fields');
select pg_temp.check(public.display_board()::text not like '%สมศรี%' and public.display_board()::text not like '%000101%',
                     'board text has no name or HN');
select pg_temp.as_user(9);
select pg_temp.check(jsonb_array_length(public.display_board() -> 'rows') = 0, 'other clinic screen sees none of our queue');
select pg_temp.as_user(7);
select pg_temp.must_fail($$select public.display_board()$$, '%ไม่มีสิทธิ์%');
select pg_temp.as_user(3);
select pg_temp.check(jsonb_array_length(public.display_board() -> 'rows') >= 1, 'nurse may open the board');

-- 2b. wait estimate per station
select pg_temp.check((public.display_board() -> 'mins' ->> 'triage')::int = 5 and (public.board_minutes() ->> 'doctor')::int = 12,
                     'no history yet: default minutes per patient');
reset role;
insert into public.visit_status_log (clinic_id, visit_id, status, at)
select v.clinic_id, v.id, s.status::public.visit_status, now() - make_interval(mins => s.ago)
  from (select id, clinic_id from public.visits where id = (select id from opened)) v,
       (values ('triage', 60), ('doctor', 56), ('triage', 55), ('doctor', 48), ('triage', 47), ('doctor', 35)) s(status, ago);
set role authenticated; select pg_temp.as_user(3);
select pg_temp.check((public.board_minutes() ->> 'triage')::int = 8, 'estimate from today''s log: (4 + 7 + 12) / 3 = 8 minutes');
select pg_temp.as_user(7);
select pg_temp.must_fail($$select public.board_minutes()$$, '%ไม่มีสิทธิ์%');
select pg_temp.as_user(3);

-- 3. kiosk check-in
select pg_temp.as_user(3);
select pg_temp.must_fail($$select public.kiosk_checkin('3500100567894', 2523)$$, '%ไม่มีสิทธิ์ออกคิว%');
select pg_temp.as_user(7);
select pg_temp.must_fail($$select public.kiosk_checkin('3500100567894', 2523)$$, '%ไม่มีสิทธิ์ออกคิว%');

select pg_temp.as_user(6);
select pg_temp.check(public.kiosk_checkin('1234567890123', 2523) ->> 'reason' = 'bad_cid', 'kiosk rejects bad CID checksum');
select pg_temp.check(public.kiosk_checkin('3500100567894', 2500) ->> 'reason' = 'not_found', 'wrong birth year is not found');
select pg_temp.check(public.kiosk_checkin('3500100567894', 2500)::text not like '%เอกชัย%', 'miss says nothing about the patient');
create temp table k1 as select public.kiosk_checkin('3-5001-00567-89-4', 2523) r;
select pg_temp.check((select r ->> 'ok' from k1) = 'true' and (select r ->> 'queue_no' from k1) ~ '^K\d{3}$',
                     'kiosk issues a K number (dashes ignored)');
select pg_temp.check((select r::text from k1) not like '%เอกชัย%' and (select r::text from k1) not like '%000105%',
                     'kiosk answer has no name or HN');
select pg_temp.check((select r ->> 'station' from k1) is not null and (select (r ->> 'existing')::boolean from k1) = false, 'new visit with station');
select pg_temp.check(public.kiosk_checkin('3500100567894', 2523) ->> 'queue_no' = (select r ->> 'queue_no' from k1)
                     and (public.kiosk_checkin('3500100567894', 2523) ->> 'existing')::boolean, 'second check-in reprints same number');
select pg_temp.check(public.kiosk_checkin('3500100123457', 2495) ->> 'queue_no' = (select queue_no from opened),
                     'patient already queued at the counter gets that number');
reset role;
select pg_temp.check((select channel::text from public.visits where queue_no = (select r ->> 'queue_no' from k1)
                       and visit_date = private.today()) = 'K', 'visit stored with channel K');
select pg_temp.check(exists (select 1 from public.line_messages m join public.patients p on p.id = m.patient_id
                             where p.hn = '000105' and m.body like '%' || (select r ->> 'queue_no' from k1) || '%'),
                     'LINE-linked patient told the kiosk number');
set role authenticated;

-- other clinic's kiosk cannot find our patient
select pg_temp.as_user(9);
select pg_temp.check(public.kiosk_checkin('3500100234569', 2491) ->> 'reason' = 'not_found', 'other clinic kiosk cannot find our patient');

-- lockout after repeated misses
select pg_temp.as_user(6);
do $$ begin for i in 1..8 loop perform public.kiosk_checkin('3500100234569', 2400 + i); end loop; end $$;
select pg_temp.check(public.kiosk_checkin('3500100234569', 2491) ->> 'reason' = 'locked', 'kiosk locks after 8 misses in 5 min');
reset role;
select pg_temp.check(not exists (select 1 from public.visits v join public.patients p on p.id = v.patient_id
                                 where p.hn = '000102' and v.visit_date = private.today() and v.channel = 'K'),
                     'locked kiosk issued nothing');
set role authenticated;
select pg_temp.as_user(6);
select pg_temp.must_fail($$select count(*) from private.kiosk_attempts$$, '%permission denied%');

-- staff still see their data
select pg_temp.as_user(2);
select pg_temp.check((select count(*) from public.patients) > 0, 'reception still reads patients');
select pg_temp.check((select count(*) from public.staff) > 1, 'reception still reads staff list');

reset role;

-- 5. kiosk "call staff" button
set role authenticated;
select pg_temp.as_user(6);
create temp table call1 as select public.kiosk_call_staff() as r;
select pg_temp.check((select (r ->> 'ok')::boolean from call1), 'kiosk can call staff');
select pg_temp.check(public.kiosk_call_staff() ->> 'id' = (select r ->> 'id' from call1), 'pressing again reuses the open call');
select pg_temp.check((select count(*) from public.kiosk_calls) = 0, 'kiosk device cannot read the call list');
select pg_temp.as_user(7);
select pg_temp.must_fail($$select public.kiosk_call_staff()$$, '%ไม่มีสิทธิ์%');
select pg_temp.check((select count(*) from public.kiosk_calls) = 0, 'porter cannot read kiosk calls');
select pg_temp.must_fail($$select public.kiosk_call_done(1)$$, '%ไม่มีสิทธิ์%');
select pg_temp.as_user(9);
select pg_temp.check(public.kiosk_call_staff() ->> 'id' <> (select r ->> 'id' from call1), 'other clinic kiosk gets its own call');
select pg_temp.as_user(3);
select pg_temp.check((select count(*) from public.kiosk_calls where done_at is null) = 1, 'nurse sees only own clinic open call');
select pg_temp.check((select device from public.kiosk_calls) = 'จอหน้าห้องรอ', 'call names the device');
select pg_temp.as_user(2);
select public.kiosk_call_done((select (r ->> 'id')::bigint from call1));
select pg_temp.check((select done_at is not null and done_by = '10000000-0000-4000-8000-000000000002'
  from public.kiosk_calls), 'reception closes the call');
select pg_temp.must_fail($$update public.kiosk_calls set done_at = null$$, '%permission denied%');
select pg_temp.as_user(6);
select pg_temp.check(public.kiosk_call_staff() ->> 'id' <> (select r ->> 'id' from call1), 'after closing, a new press opens a new call');
reset role;
rollback;
\echo DISPLAY TESTS PASSED
