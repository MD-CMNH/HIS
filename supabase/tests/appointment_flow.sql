-- Appointment book: opening hours, closed dates, booking roles, reschedule,
-- evening-before reminder, LINE self-service (book / move / cancel /
-- confirm). Run after migrations + seed.sql, like clinic_flow.sql.
-- Uses dates a week or more ahead so the result does not depend on the
-- time of day. Everything is rolled back.
\set ON_ERROR_STOP 1
\set QUIET 1

begin;

insert into auth.users (id, email) values
 ('10000000-0000-4000-8000-000000000001','admin@test'), ('10000000-0000-4000-8000-000000000002','recep@test'),
 ('10000000-0000-4000-8000-000000000004','doc@test'), ('10000000-0000-4000-8000-000000000005','pharm@test'),
 ('10000000-0000-4000-8000-000000000009','other@test');
insert into public.clinics (id, name) values ('00000000-0000-4000-8000-000000000002', 'คลินิกอื่น');
insert into public.staff (user_id, clinic_id, role, display_name) values
 ('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','admin','ผู้ดูแลระบบ'),
 ('10000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','reception','จนท.เวชระเบียน'),
 ('10000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000001','doctor','นพ.ทดสอบ'),
 ('10000000-0000-4000-8000-000000000005','00000000-0000-4000-8000-000000000001','pharmacist','ภก.ทดสอบ'),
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
-- first date at least 7 days ahead that falls on weekday w (0 = Sunday)
create function pg_temp.next_dow(w int) returns date language sql as $$
  select g::date from generate_series(private.today() + 7, private.today() + 14, interval '1 day') g
   where extract(dow from g) = w limit 1 $$;
create temp table t (k text primary key, v text);
create temp table j (k text primary key, v jsonb);
grant all on t, j to authenticated, service_role;

-- ---------------- opening hours and closures (admin) ----------------
set role authenticated; select pg_temp.as_user(1);
-- no clinic_hours rows yet: queue_policy hours every day, 08:00-20:00 every 30 min
select pg_temp.check(jsonb_array_length(public.appt_day(pg_temp.next_dow(0)) -> 'slots') = 24, 'default: 24 slots on any day');
-- Mon-Fri split shift 09:00-12:00 + 17:00-20:00, Saturday morning, Sunday closed
insert into public.clinic_hours (dow, open_time, close_time)
select d, o, c from generate_series(1, 5) d, (values ('09:00'::time, '12:00'::time), ('17:00', '20:00')) h(o, c);
insert into public.clinic_hours (dow, open_time, close_time) values (6, '08:00', '12:00');
select pg_temp.check(jsonb_array_length(public.appt_day(pg_temp.next_dow(1)) -> 'slots') = 12, 'weekday: 6 morning + 6 evening slots');
select pg_temp.check((public.appt_day(pg_temp.next_dow(1)) -> 'slots' -> 6 ->> 'time') = '17:00', 'evening shift starts at 17:00');
select pg_temp.check(jsonb_array_length(public.appt_day(pg_temp.next_dow(0)) -> 'slots') = 0, 'Sunday has no slots');
insert into public.clinic_closures (day, reason) values (pg_temp.next_dow(3), 'หยุดชดเชย');
select pg_temp.check((public.appt_day(pg_temp.next_dow(3)) ->> 'closed') = 'หยุดชดเชย', 'closure shows its reason');
select pg_temp.check((select closed from public.appt_calendar(pg_temp.next_dow(3), 1)) = 'หยุดชดเชย', 'calendar marks the closed day');

select pg_temp.as_user(2);
select pg_temp.must_fail($$insert into public.clinic_hours (dow, open_time, close_time) values (0, '09:00', '12:00')$$, '%row-level security%');
select pg_temp.must_fail($$insert into public.clinic_closures (day, reason) values (current_date + 30, 'x')$$, '%row-level security%');
select pg_temp.as_user(9);
select pg_temp.check((select count(*) from public.clinic_hours) = 0, 'other clinic sees none of our hours');

-- ---------------- booking rules ----------------
select pg_temp.as_user(2);
select pg_temp.must_fail(format($$insert into public.appointments (patient_id, appt_date, appt_time, via)
  values ('00000000-0000-4000-8000-000000000101', %L, '09:00', 'T')$$, pg_temp.next_dow(0)), '%ไม่ตรงกับรอบ%');
select pg_temp.must_fail(format($$insert into public.appointments (patient_id, appt_date, appt_time, via)
  values ('00000000-0000-4000-8000-000000000101', %L, '09:00', 'T')$$, pg_temp.next_dow(3)), '%ปิดวันที่%หยุดชดเชย%');
select pg_temp.must_fail(format($$insert into public.appointments (patient_id, appt_date, appt_time, via)
  values ('00000000-0000-4000-8000-000000000101', %L, '13:00', 'T')$$, pg_temp.next_dow(1)), '%ไม่ตรงกับรอบ%');
insert into public.appointments (patient_id, appt_date, appt_time, via, reason)
values ('00000000-0000-4000-8000-000000000103', pg_temp.next_dow(1), '17:30', 'T', 'ฟังผลเลือด');
select pg_temp.check((select body from public.line_messages where patient_id = '00000000-0000-4000-8000-000000000103' order by id desc limit 1)
                     like 'นัดหมาย % 17:30 น.%', 'booking message sent');
select pg_temp.check((select body from public.line_messages where patient_id = '00000000-0000-4000-8000-000000000103' order by id desc limit 1)
                     not like '%ฟังผลเลือด%', 'reason is not sent over LINE');

-- doctor books a follow-up; pharmacist cannot book
select pg_temp.as_user(4);
insert into public.appointments (patient_id, appt_date, appt_time, via, reason)
values ('00000000-0000-4000-8000-000000000102', pg_temp.next_dow(2), '09:00', 'T', 'ติดตามความดัน');
select pg_temp.as_user(5);
select pg_temp.must_fail(format($$insert into public.appointments (patient_id, appt_date, appt_time, via)
  values ('00000000-0000-4000-8000-000000000104', %L, '09:30', 'T')$$, pg_temp.next_dow(2)), '%row-level security%');

-- ---------------- reschedule ----------------
select pg_temp.as_user(2);
insert into t select 'old', id from public.appointments where patient_id = '00000000-0000-4000-8000-000000000103' and status = 'booked';
select pg_temp.must_fail(format($$update public.appointments set appt_time = '18:00' where id = %L$$, (select v from t where k = 'old')), '%เลื่อนนัด%');
insert into t select 'msgs', count(*)::text from public.line_messages where patient_id = '00000000-0000-4000-8000-000000000103';
update public.appointments set prep = 'งดน้ำงดอาหารหลังเที่ยงคืน' where id = (select v from t where k = 'old')::uuid;
select pg_temp.check((select count(*) from public.line_messages where patient_id = '00000000-0000-4000-8000-000000000103')
                     = (select v from t where k = 'msgs')::int, 'preparation text sends no LINE message');
insert into t select 'new', (public.reschedule_appointment((select v from t where k = 'old')::uuid, pg_temp.next_dow(1), '18:00')).id;
select pg_temp.check((select status::text || ':' || rescheduled_to from public.appointments where id = (select v from t where k = 'old')::uuid)
                     = 'cancelled:' || (select v from t where k = 'new'), 'old appointment cancelled and linked to the new one');
select pg_temp.check((select reason from public.appointments where id = (select v from t where k = 'new')::uuid) = 'ฟังผลเลือด', 'reason carried over');
select pg_temp.check((select prep from public.appointments where id = (select v from t where k = 'new')::uuid) like 'งดน้ำ%', 'preparation text carried over');
select pg_temp.check((select count(*) from public.line_messages where patient_id = '00000000-0000-4000-8000-000000000103')
                     = (select v from t where k = 'msgs')::int + 1, 'reschedule sends exactly one message');
select pg_temp.check((select body from public.line_messages where patient_id = '00000000-0000-4000-8000-000000000103' order by id desc limit 1)
                     like 'เลื่อนนัดจาก % 17:30 น. เป็น % 18:00 น.%', 'one combined "moved" message');
select pg_temp.must_fail(format($$update public.appointments set status = 'booked' where id = %L$$, (select v from t where k = 'old')), '%ปิดไปแล้ว%');
-- a stale screen cannot re-cancel a moved appointment and overwrite why
select pg_temp.must_fail(format($$update public.appointments set status = 'cancelled', cancel_reason = 'x' where id = %L$$, (select v from t where k = 'old')), '%ปิดไปแล้ว%');
select pg_temp.check((select cancel_reason from public.appointments where id = (select v from t where k = 'old')::uuid) = 'เลื่อนนัด', 'moved appointment keeps its reason');
select pg_temp.as_user(5);
select pg_temp.must_fail(format($$select public.reschedule_appointment(%L, %L, '18:30')$$, (select v from t where k = 'new'), pg_temp.next_dow(1)), '%ไม่มีสิทธิ์%');
reset role;

-- ---------------- evening-before reminder ----------------
alter table public.appointments disable trigger appointments_guard;
insert into public.appointments (clinic_id, patient_id, appt_date, appt_time, via)
values ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000103', private.today() + 1, '10:00', 'T');
alter table public.appointments enable trigger appointments_guard;
select pg_temp.check(private.remind_tomorrow() = 1, 'reminds tomorrow''s appointment');
select pg_temp.check((select body from public.line_messages where patient_id = '00000000-0000-4000-8000-000000000103' order by id desc limit 1)
                     like 'เตือนนัดพรุ่งนี้%ยืนยันมาตามนัด%', 'reminder asks for confirmation');
select pg_temp.check(private.remind_tomorrow() = 0, 'never reminds twice');

-- ---------------- LINE self-service ----------------
-- one LINE user linked to 101 (self) and 104 (as relative); another linked to 105 only
insert into public.line_links (clinic_id, patient_id, line_user_id, display_name, is_proxy) values
 ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101', 'U00000000000000000000000000000001', 'สมศรี', false),
 ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000104', 'U00000000000000000000000000000001', 'สมศรี', true),
 ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000105', 'U00000000000000000000000000000002', 'x', false);

set role service_role; select pg_temp.as_user(0);
select pg_temp.check(public.line_appt('U000000000000000000000000000000ff', '{"a":"book"}') ->> 'text' like 'LINE นี้ยังไม่ได้เชื่อม%', 'unlinked user is told to link');
select pg_temp.check(public.line_appt('U00000000000000000000000000000001', '{"a":"book","p":"oops"}') ->> 'text' like 'ข้อมูลไม่ถูกต้อง%', 'bad postback data handled');

-- two patients on this LINE: ask who first
insert into j select 'who', public.line_appt('U00000000000000000000000000000001', '{"a":"book"}');
select pg_temp.check(jsonb_array_length((select v from j where k = 'who') -> 'options') = 2, 'asks which patient');
-- cannot book for a patient linked to someone else
select pg_temp.check(public.line_appt('U00000000000000000000000000000001',
  '{"a":"book","p":"00000000-0000-4000-8000-000000000105"}') ->> 'text' = 'ไม่พบผู้ป่วยนี้', 'cannot book for an unlinked patient');

-- pick patient 101 -> list of days (Sunday and the closed day never offered)
insert into j select 'days', public.line_appt('U00000000000000000000000000000001', '{"a":"book","p":"00000000-0000-4000-8000-000000000101"}');
select pg_temp.check(jsonb_array_length((select v from j where k = 'days') -> 'options') between 1 and 12, 'offers up to 12 days');
select pg_temp.check(not exists (select 1 from jsonb_array_elements((select v from j where k = 'days') -> 'options') o
                                  where o ->> 'data' like '%d=' || pg_temp.next_dow(3) || '%'
                                     or extract(dow from substring(o ->> 'data' from 'd=([0-9-]+)')::date) = 0),
                     'closed day and Sunday not offered');
-- Monday has 12 slots: listed directly, no morning/evening step
insert into j select 'times', public.line_appt('U00000000000000000000000000000001',
  jsonb_build_object('a', 'book', 'p', '00000000-0000-4000-8000-000000000101', 'd', pg_temp.next_dow(1)));
select pg_temp.check(((select v from j where k = 'times') -> 'options' -> 0 ->> 'label') = '09:00 น.', 'times listed');
insert into j select 'booked', public.line_appt('U00000000000000000000000000000001',
  jsonb_build_object('a', 'book', 'p', '00000000-0000-4000-8000-000000000101', 'd', pg_temp.next_dow(1), 't', '09:30'));
select pg_temp.check(((select v from j where k = 'booked') ->> 'text') like 'จองนัด แล้ว%นางสมศรี%09:30 น.%', 'booked by LINE');
select pg_temp.check((select via::text || status::text from public.appointments where patient_id = '00000000-0000-4000-8000-000000000101'
                       and appt_date = pg_temp.next_dow(1)) = 'Lbooked', 'stored as a LINE booking');
select pg_temp.check((select count(*) from public.line_messages where patient_id = '00000000-0000-4000-8000-000000000101') = 0,
                     'no extra push: the reply already told the patient');
-- the same day is not offered again for this patient
select pg_temp.check(not exists (select 1 from jsonb_array_elements(public.line_appt('U00000000000000000000000000000001',
  '{"a":"book","p":"00000000-0000-4000-8000-000000000101"}') -> 'options') o where o ->> 'data' like '%d=' || pg_temp.next_dow(1) || '%'),
  'day with an existing booking not offered');
-- Saturday 08:00-12:00 = 8 slots; a 14-slot day would ask for a period first
reset role;
delete from public.clinic_hours where dow = 6;
insert into public.clinic_hours (clinic_id, dow, open_time, close_time) values ('00000000-0000-4000-8000-000000000001', 6, '08:00', '20:00');
set role service_role; select pg_temp.as_user(0);
insert into j select 'per', public.line_appt('U00000000000000000000000000000001',
  jsonb_build_object('a', 'book', 'p', '00000000-0000-4000-8000-000000000104', 'd', pg_temp.next_dow(6)));
select pg_temp.check(((select v from j where k = 'per') -> 'options' -> 0 ->> 'label') like 'เช้า (ว่าง 8 รอบ)', 'long day asks for a period first');
select pg_temp.check(jsonb_array_length(public.line_appt('U00000000000000000000000000000001',
  jsonb_build_object('a', 'book', 'p', '00000000-0000-4000-8000-000000000104', 'd', pg_temp.next_dow(6), 'per', 'eve')) -> 'options') = 6,
  'evening period lists 6 times');
-- a full slot fails cleanly
reset role;
update public.queue_policy set cap = 1;
set role service_role; select pg_temp.as_user(0);
select pg_temp.check(public.line_appt('U00000000000000000000000000000001',
  jsonb_build_object('a', 'book', 'p', '00000000-0000-4000-8000-000000000104', 'd', pg_temp.next_dow(1), 't', '09:30')) ->> 'text'
  like 'จองไม่สำเร็จ: รอบนี้เต็มแล้ว%', 'full slot reported, nothing booked');

-- move: only one appointment on this LINE -> straight to the day list
insert into j select 'move', public.line_appt('U00000000000000000000000000000001', '{"a":"move"}');
select pg_temp.check(((select v from j where k = 'move') ->> 'text') like 'เลื่อนนัด % 09:30 น. ไปวันไหน', 'move asks for the new day');
insert into t select 'lineappt', id from public.appointments where patient_id = '00000000-0000-4000-8000-000000000101' and status = 'booked';
select pg_temp.check(public.line_appt('U00000000000000000000000000000001',
  jsonb_build_object('a', 'move', 'x', (select v from t where k = 'lineappt'), 'd', pg_temp.next_dow(1), 't', '10:00')) ->> 'text'
  like 'เลื่อนนัด แล้ว%10:00 น.%', 'moved by LINE');
select pg_temp.check((select count(*) from public.line_messages where patient_id = '00000000-0000-4000-8000-000000000101') = 0,
                     'LINE move sends no extra push');
-- someone else's appointment id is refused
select pg_temp.check(public.line_appt('U00000000000000000000000000000002',
  jsonb_build_object('a', 'cancel', 'x', (select id from public.appointments where patient_id = '00000000-0000-4000-8000-000000000101' and status = 'booked'))) ->> 'text'
  = 'ไม่พบนัดนี้', 'cannot touch another family''s appointment');

-- confirm (appointments within 2 days) and cancel (asks first)
reset role;
alter table public.appointments disable trigger appointments_guard;
insert into public.appointments (clinic_id, patient_id, appt_date, appt_time, via)
values ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000104', private.today() + 1, '11:00', 'T');
alter table public.appointments enable trigger appointments_guard;
set role service_role; select pg_temp.as_user(0);
select pg_temp.check(public.line_appt('U00000000000000000000000000000001', '{"a":"confirm"}') ->> 'text' like 'ยืนยันนัดแล้ว%11:00 น.%', 'confirm by LINE');
select pg_temp.check((select confirmed_at is not null from public.appointments where patient_id = '00000000-0000-4000-8000-000000000104' and status = 'booked'), 'confirmed_at set');
insert into j select 'pick', public.line_appt('U00000000000000000000000000000001', '{"a":"cancel"}');
select pg_temp.check(jsonb_array_length((select v from j where k = 'pick') -> 'options') = 2, 'two appointments: asks which to cancel');
insert into t select 'c', id from public.appointments where patient_id = '00000000-0000-4000-8000-000000000104' and status = 'booked';
select pg_temp.check(public.line_appt('U00000000000000000000000000000001', jsonb_build_object('a', 'cancel', 'x', (select v from t where k = 'c'))) ->> 'text'
                     like 'ยกเลิกนัด % ใช่ไหม', 'cancel asks for confirmation');
select pg_temp.check((select status from public.appointments where id = (select v from t where k = 'c')::uuid) = 'booked', 'nothing cancelled yet');
select pg_temp.check(public.line_appt('U00000000000000000000000000000001', jsonb_build_object('a', 'cancel', 'x', (select v from t where k = 'c'), 'ok', '1')) ->> 'text'
                     like 'ยกเลิกนัด % แล้ว%', 'cancelled by LINE');
select pg_temp.check((select status::text || ':' || cancel_reason from public.appointments where id = (select v from t where k = 'c')::uuid)
                     = 'cancelled:ผู้ป่วยยกเลิกทาง LINE', 'cancel reason recorded');
reset role;

-- ---------------- buttons on cards ----------------
select pg_temp.check(exists (select 1 from public.line_messages where appointment_id is not null and body like 'นัดหมาย%'),
                     'a counter booking card carries its appointment');
insert into t select 'r', id from public.appointments where patient_id = '00000000-0000-4000-8000-000000000103' and appt_date = private.today() + 1;
select pg_temp.check((select appointment_id::text from public.line_messages where body like 'เตือนนัดพรุ่งนี้%' order by id desc limit 1)
                     = (select v from t where k = 'r'), 'reminder carries its appointment');
select pg_temp.check((select string_agg(b ->> 'label', ',') from jsonb_array_elements(private.appt_buttons((select v from t where k = 'r')::uuid)) b)
                     = 'ยืนยันมาตามนัด,เลื่อนนัด,ยกเลิกนัด', 'reminder buttons: confirm, move, cancel');
select pg_temp.check(private.appt_buttons((select v from t where k = 'r')::uuid) -> 1 ->> 'data' like 'a=move&x=%', 'no LIFF: move is a chat postback');
insert into private.app_settings values ('liff_id', '2001234567-AbCdEfGh');
select pg_temp.check(private.appt_buttons((select v from t where k = 'r')::uuid) -> 1 ->> 'uri'
                     = 'https://liff.line.me/2001234567-AbCdEfGh?x=' || (select v from t where k = 'r'), 'with LIFF: move opens the calendar');
-- an appointment more than 2 days away gets no confirm button
select pg_temp.check((select string_agg(b ->> 'label', ',') from jsonb_array_elements(private.appt_buttons(
                       (select id from public.appointments where patient_id = '00000000-0000-4000-8000-000000000101' and status = 'booked' limit 1))) b)
                     = 'เลื่อนนัด,ยกเลิกนัด', 'far appointment: no confirm button');
select pg_temp.check(private.appt_buttons((select v from t where k = 'c')::uuid) is null, 'cancelled appointment: no buttons');

set role service_role; select pg_temp.as_user(0);
select pg_temp.check((select buttons from public.line_claim(500) c where c.body like 'เตือนนัดพรุ่งนี้%' order by c.id desc limit 1) -> 0 ->> 'data'
                     like 'a=confirm&x=%', 'line_claim hands out the buttons');
reset role;

-- confirm one appointment from its button
alter table public.appointments disable trigger appointments_guard;
insert into public.appointments (clinic_id, patient_id, appt_date, appt_time, via)
values ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000104', private.today() + 2, '10:00', 'T');
alter table public.appointments enable trigger appointments_guard;
insert into t select 'b', id from public.appointments where patient_id = '00000000-0000-4000-8000-000000000104' and status = 'booked';
set role service_role; select pg_temp.as_user(0);
select pg_temp.check(public.line_appt('U00000000000000000000000000000002', jsonb_build_object('a', 'confirm', 'x', (select v from t where k = 'b'))) ->> 'text'
                     like 'นัดนี้ปิดไปแล้ว%', 'cannot confirm someone else''s appointment');
select pg_temp.check(public.line_appt('U00000000000000000000000000000001', jsonb_build_object('a', 'confirm', 'x', (select v from t where k = 'b'))) ->> 'text'
                     like 'ยืนยันนัดแล้ว%10:00 น.', 'confirm button');
select pg_temp.check((select string_agg(b ->> 'label', ',') from jsonb_array_elements(private.appt_buttons((select v from t where k = 'b')::uuid)) b)
                     = 'เลื่อนนัด,ยกเลิกนัด', 'confirmed: confirm button gone');
-- chat booking offers the calendar when LIFF is set
select pg_temp.check(public.line_appt('U00000000000000000000000000000001', '{"a":"book","p":"00000000-0000-4000-8000-000000000101"}') -> 'link' ->> 'uri'
                     = 'https://liff.line.me/2001234567-AbCdEfGh?p=00000000-0000-4000-8000-000000000101', 'chat booking links the calendar');

-- ---------------- LIFF calendar ----------------
select pg_temp.check(public.line_liff('U000000000000000000000000000000ff', '{}') = '{"linked": false}', 'calendar: unlinked user');
insert into j select 'l0', public.line_liff('U00000000000000000000000000000001', '{}');
select pg_temp.check((select (v ->> 'patient') is null and jsonb_array_length(v -> 'patients') = 2 and jsonb_array_length(v -> 'days') = 0
                        and jsonb_array_length(v -> 'appts') >= 2 from j where k = 'l0'), 'calendar: two patients, choose first');
insert into j select 'l1', public.line_liff('U00000000000000000000000000000001', '{"p":"00000000-0000-4000-8000-000000000101"}');
select pg_temp.check((select jsonb_array_length(v -> 'days') = (select line_book_days + 1 from public.queue_policy
                        where clinic_id = '00000000-0000-4000-8000-000000000001') from j where k = 'l1'), 'calendar: every day in range');
select pg_temp.check((select bool_and(jsonb_array_length(d -> 'free') = 0) from j, jsonb_array_elements(v -> 'days') d
                       where k = 'l1' and (extract(dow from (d ->> 'd')::date) = 0 or (d ->> 'd')::date = pg_temp.next_dow(3))),
                     'calendar: Sunday and the closed day have no times');
select pg_temp.check((select d ->> 'taken' from j, jsonb_array_elements(v -> 'days') d where k = 'l1' and (d ->> 'd')::date = pg_temp.next_dow(1)) = 'true',
                     'calendar: a day already booked is marked');
insert into j select 'l2', public.line_liff('U00000000000000000000000000000001', jsonb_build_object('x', (select v from t where k = 'b')));
select pg_temp.check((select v -> 'move' ->> 'x' = (select v from t where k = 'b') and v ->> 'patient' = '00000000-0000-4000-8000-000000000104'
                        from j where k = 'l2'), 'calendar: move mode');
insert into j select 'l3', public.line_liff('U00000000000000000000000000000002', jsonb_build_object('x', (select v from t where k = 'b')));
select pg_temp.check((select v -> 'move' = 'null' and v ->> 'patient' = '00000000-0000-4000-8000-000000000105' from j where k = 'l3'),
                     'calendar: someone else''s appointment is ignored');
select pg_temp.check(public.line_liff_act('U00000000000000000000000000000001', '{"a":"noop"}') ->> 'text' = 'ไม่รู้จักคำสั่งนี้', 'calendar: only booking actions');
insert into j select 'lb', public.line_liff_act('U00000000000000000000000000000001',
  (select jsonb_build_object('a', 'move', 'x', (select v from t where k = 'b'), 'd', d ->> 'd', 't', d -> 'free' ->> 0)
     from j, jsonb_array_elements(v -> 'days') d where k = 'l2' and (d ->> 'd')::date > private.today() + 3
      and jsonb_array_length(d -> 'free') > 0 order by d ->> 'd' limit 1));
select pg_temp.check((select v ->> 'text' like 'เลื่อนนัด แล้ว%' and v ? 'appt' from j where k = 'lb'), 'calendar: move');
select pg_temp.check((select (v ->> 'ok')::boolean from j where k = 'lb'), 'calendar: move reports ok');
select pg_temp.check(not (public.line_liff_act('U00000000000000000000000000000002', jsonb_build_object('a', 'cancel', 'x', (select v from t where k = 'b'), 'ok', '1')) ->> 'ok')::boolean,
                     'calendar: failed cancel is not ok');
select pg_temp.check((select appointment_id::text from public.line_messages where patient_id = '00000000-0000-4000-8000-000000000104' order by id desc limit 1)
                     = (select v ->> 'appt' from j where k = 'lb'), 'calendar move also lands in the chat as a card');
reset role;
set role authenticated; select pg_temp.as_user(2);
select pg_temp.must_fail($$select public.line_liff('U00000000000000000000000000000001', '{}')$$, '%permission denied%');
select pg_temp.must_fail($$select public.line_liff_setting('2001234567-AbCdEfGh')$$, '%สิทธิ์%');
select pg_temp.as_user(1);
select pg_temp.must_fail($$select public.line_liff_setting('https://liff.line.me/x')$$, '%ไม่ถูกรูปแบบ%');
select pg_temp.check(public.line_liff_setting(' 2009999999-ZyXwVuTs ') = '2009999999-ZyXwVuTs', 'admin sets the LIFF ID');
select pg_temp.check(public.line_liff_setting() = '2009999999-ZyXwVuTs', 'admin reads the LIFF ID');
select pg_temp.check(public.line_liff_setting('') is null, 'admin clears the LIFF ID');
reset role;

set role authenticated; select pg_temp.as_user(2);
select pg_temp.must_fail($$select public.line_appt('U00000000000000000000000000000001', '{"a":"book"}')$$, '%permission denied%');
reset role;
set role anon;
select pg_temp.must_fail($$select public.appt_day(current_date)$$, '%permission denied%');
reset role;

rollback;
\echo 'APPOINTMENT TESTS PASSED'
