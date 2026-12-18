-- LINE OA flow: link code -> webhook link -> status / check-in -> outbox
-- claim and mark -> inbound -> staff reply -> unlink. Run after
-- migrations + seed.sql, like clinic_flow.sql. Everything is rolled back.
\set ON_ERROR_STOP 1
\set QUIET 1

begin;

insert into auth.users (id, email) values
 ('10000000-0000-4000-8000-000000000002','recep@test'), ('10000000-0000-4000-8000-000000000003','nurse@test'),
 ('10000000-0000-4000-8000-000000000009','other@test');
insert into public.clinics (id, name) values ('00000000-0000-4000-8000-000000000002', 'คลินิกอื่น');
insert into public.staff (user_id, clinic_id, role, display_name) values
 ('10000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','reception','จนท.เวชระเบียน'),
 ('10000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000001','nurse','พยาบาล ก.'),
 ('10000000-0000-4000-8000-000000000009','00000000-0000-4000-8000-000000000002','admin','แอดมินคลินิกอื่น');

create function pg_temp.as_user(n int) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', case when n = 0 then '' else '10000000-0000-4000-8000-00000000000' || n end, false); end $$;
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
create temp table t (k text primary key, v text);
grant all on t to authenticated, service_role;

-- patient 101 has no LINE yet; book a slot for right now (guard off: test setup only)
alter table public.appointments disable trigger appointments_guard;
insert into public.appointments (clinic_id, patient_id, appt_date, appt_time, via)
values ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000101',
        private.today(), private.local_now()::time, 'T');
alter table public.appointments enable trigger appointments_guard;

-- ---------------- staff creates a link code ----------------
set role authenticated; select pg_temp.as_user(2);
insert into t select 'code', public.line_new_code('00000000-0000-4000-8000-000000000101', false);
select pg_temp.check((select v from t where k = 'code') ~ '^\d{6}$', 'reception gets a 6-digit code');
select pg_temp.must_fail($$select public.line_link('U00000000000000000000000000000001', '123456', 'x')$$, '%permission denied%');
select pg_temp.must_fail($$select public.line_claim(10)$$, '%permission denied%');
reset role;

set role anon;
select pg_temp.must_fail($$select public.line_new_code('00000000-0000-4000-8000-000000000101', false)$$, '%permission denied%');
reset role;

-- ---------------- webhook (service_role) links the user ----------------
set role service_role; select pg_temp.as_user(0);
select pg_temp.check(public.line_link('U0000000000000000000000000000000a', '000000', 'ใครก็ได้') like 'รหัสไม่ถูกต้อง%', 'wrong code rejected');
select pg_temp.check(public.line_link('U00000000000000000000000000000001', (select v from t where k = 'code'), 'สมศรี')
                     like 'เชื่อมต่อกับข้อมูลของ นางสมศรี%', 'right code links the LINE user');
select pg_temp.check((select line_name from public.patients where hn = '000101') = 'สมศรี', 'patients.line_name mirrors the link');
select pg_temp.check(public.line_link('U00000000000000000000000000000002', (select v from t where k = 'code'), 'x') like 'รหัสไม่ถูกต้อง%', 'code works only once');
select pg_temp.check((select count(*) from public.audit_log where action = 'line_link') = 1, 'link written to audit log');

-- five wrong guesses lock the user out for an hour, even with a valid code
select public.line_link('U0000000000000000000000000000000b', lpad(g::text, 6, '0'), 'x') from generate_series(1, 5) g;
reset role; set role authenticated; select pg_temp.as_user(2);
insert into t select 'code2', public.line_new_code('00000000-0000-4000-8000-000000000104', true);
reset role; set role service_role; select pg_temp.as_user(0);
select pg_temp.check(public.line_link('U0000000000000000000000000000000b', (select v from t where k = 'code2'), 'x') like 'ใส่รหัสผิดหลายครั้ง%', 'guessing locked out');

-- ---------------- status and check-in ----------------
select pg_temp.check(public.line_status('U00000000000000000000000000000001') like '%HN 000101%นัดถัดไป%', 'status shows the patient and today''s appointment');
select pg_temp.check(public.line_status('U000000000000000000000000000000ff') like 'LINE นี้ยังไม่ได้เชื่อม%', 'unlinked user told how to link');
insert into t select 'checkin', public.line_checkin('U00000000000000000000000000000001');
select pg_temp.check((select v from t where k = 'checkin') like '%เช็คอินแล้ว ได้คิว L001%', 'LINE check-in issues an L queue number');
select pg_temp.check((select status from public.appointments where patient_id = '00000000-0000-4000-8000-000000000101' and appt_date = private.today()) = 'checked', 'appointment marked checked');
select pg_temp.check(public.line_status('U00000000000000000000000000000001') like '%คิว L001 รอซักประวัติ%', 'status shows the live queue');
select pg_temp.check(public.line_checkin('U00000000000000000000000000000001') like 'วันนี้ไม่มีนัด%', 'second check-in does nothing');

-- ---------------- outbox ----------------
select pg_temp.check((select count(*) from public.line_messages where patient_id = '00000000-0000-4000-8000-000000000101' and send_status = 'pending') >= 1, 'check-in message queued');
create temp table c as select * from public.line_claim(50);
select pg_temp.check((select recipients from c c1 join public.line_messages m on m.id = c1.id
                       where m.patient_id = '00000000-0000-4000-8000-000000000101' limit 1) = array['U00000000000000000000000000000001'],
                     'claim returns the linked LINE user as recipient');
select pg_temp.check((select count(*) from public.line_claim(50)) = 0, 'claimed rows are not handed out twice');
select public.line_mark(id, 'sent') from c;
select pg_temp.check((select count(*) from public.line_messages where id in (select id from c) and send_status = 'sent' and sent_at is not null) = (select count(*) from c), 'marked sent');

-- a retry goes back to pending until the fifth attempt, then fails
insert into public.line_messages (clinic_id, patient_id, body) values ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101', 'retry me');
select public.line_mark(id, 'retry', 'LINE 500') from public.line_claim(50);
select pg_temp.check((select send_status from public.line_messages where body = 'retry me') = 'pending', 'retry returns to pending');
update public.line_messages set attempts = 4 where body = 'retry me';
select public.line_mark(id, 'retry', 'LINE 500') from public.line_claim(50);
select pg_temp.check((select send_status || ':' || last_error from public.line_messages where body = 'retry me') = 'failed:LINE 500', 'gives up after 5 attempts');

-- inbound text is stored for staff
select pg_temp.check(public.line_inbound('U00000000000000000000000000000001', 'ขอเลื่อนนัดได้ไหมคะ') = 1, 'inbound stored per linked patient');
reset role;
select private.kick_line_sender();  -- no settings yet: must be a silent no-op

-- ---------------- staff side ----------------
set role authenticated; select pg_temp.as_user(3);
select pg_temp.check((select count(*) from public.line_messages where from_patient and body like 'ขอเลื่อนนัด%') = 1, 'nurse reads the inbound message');
insert into public.line_messages (clinic_id, patient_id, body)
values ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101', 'เลื่อนได้ค่ะ โทร 02-000-0000');
select pg_temp.must_fail($$insert into public.line_messages (clinic_id, patient_id, body, from_patient, send_status)
  values ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101', 'fake', true, 'inbound')$$, '%row-level security%');
select pg_temp.must_fail($$insert into public.line_messages (clinic_id, patient_id, body, send_status)
  values ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101', 'x', 'sent')$$, '%row-level security%');
select pg_temp.check((select count(*) from public.line_links) = 1, 'staff see their clinic''s links');
select pg_temp.as_user(9);
select pg_temp.check((select count(*) from public.line_links) = 0, 'other clinic sees no links');
select pg_temp.check((select count(*) from public.line_link_codes) = 0, 'other clinic sees no codes');
reset role;

-- ---------------- unlink (unfollow) ----------------
set role service_role; select pg_temp.as_user(0);
select pg_temp.check(public.line_unlink_user('U00000000000000000000000000000001') = 1, 'unfollow removes the link');
reset role;
select pg_temp.check((select line_name from public.patients where hn = '000101') is null, 'line_name cleared when no link remains');

rollback;
\echo 'LINE TESTS PASSED'
