-- Medical certificates and physiotherapy / X-ray orders.
-- Run after migrations + seed.sql.
\set ON_ERROR_STOP 1
\set QUIET 1

begin;

insert into auth.users (id, email) values
 ('10000000-0000-4000-8000-000000000001','admin@test'),('10000000-0000-4000-8000-000000000002','recep@test'),
 ('10000000-0000-4000-8000-000000000003','nurse@test'),('10000000-0000-4000-8000-000000000004','doc@test'),
 ('10000000-0000-4000-8000-000000000005','pt@test'),('10000000-0000-4000-8000-000000000006','xr@test'),
 ('10000000-0000-4000-8000-000000000007','porter@test'),('10000000-0000-4000-8000-000000000008','doc2@test'),
 ('10000000-0000-4000-8000-000000000009','other@test');
insert into public.clinics (id, name) values ('00000000-0000-4000-8000-000000000002', 'คลินิกอื่น');
insert into public.staff (user_id, clinic_id, role, display_name) values
 ('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','admin','ผู้ดูแลระบบ'),
 ('10000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','reception','จนท.เวชระเบียน'),
 ('10000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000001','nurse','พยาบาล ก.'),
 ('10000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000001','doctor','นพ.ทดสอบ'),
 ('10000000-0000-4000-8000-000000000005','00000000-0000-4000-8000-000000000001','physio','นักกายภาพ ก.'),
 ('10000000-0000-4000-8000-000000000006','00000000-0000-4000-8000-000000000001','radiology','นักรังสี ก.'),
 ('10000000-0000-4000-8000-000000000007','00000000-0000-4000-8000-000000000001','porter','เปล ก.'),
 ('10000000-0000-4000-8000-000000000008','00000000-0000-4000-8000-000000000001','doctor','พญ.สอง'),
 ('10000000-0000-4000-8000-000000000009','00000000-0000-4000-8000-000000000002','doctor','หมอคลินิกอื่น');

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

set role authenticated;
select pg_temp.as_user(2);
create temp table v1 as select * from public.open_visit('00000000-0000-4000-8000-000000000101', 'A');
reset role; grant select on v1 to authenticated; set role authenticated;

-- ---------------------------------------------------------------- certificates
select pg_temp.as_user(2);
select pg_temp.must_fail($$select public.issue_cert(jsonb_build_object('patient_id','00000000-0000-4000-8000-000000000101','kind','general'))$$,
  '%เฉพาะแพทย์%');
select pg_temp.as_user(4);
select pg_temp.must_fail($$select public.issue_cert(jsonb_build_object('patient_id','00000000-0000-4000-8000-000000000101','kind','general'))$$,
  '%ใบอนุญาต%');
create temp table c1 as select * from public.issue_cert(jsonb_build_object(
  'patient_id','00000000-0000-4000-8000-000000000101','visit_id',(select id from v1),'kind','general',
  'doctor_license','ว.12345','diagnosis','Migraine','opinion','ควรพักรักษาตัว',
  'rest_from', private.today(), 'rest_to', private.today() + 2));
reset role; grant select on c1 to authenticated; set role authenticated;
select pg_temp.check((select cert_no from c1) ~ '^MC\d{2}-00001$', 'first certificate number MCyy-00001');
select pg_temp.check((select doctor_name = 'นพ.ทดสอบ' and doctor_license = 'ว.12345' from c1), 'doctor name and licence copied');
select pg_temp.check((select license_no from public.staff where user_id = '10000000-0000-4000-8000-000000000004') = 'ว.12345',
  'licence remembered for next time');
select pg_temp.check(exists (select 1 from public.visit_charges x join public.services s on s.id = x.service_id
  where x.visit_id = (select id from v1) and s.code = 'CERT'), 'certificate fee added to the open visit');
create temp table c2 as select * from public.issue_cert(jsonb_build_object(
  'patient_id','00000000-0000-4000-8000-000000000101','kind','driving','no_listed_disease',true,'sys',120,'dia',80));
reset role; grant select on c2 to authenticated; set role authenticated;
select pg_temp.check((select cert_no from c2) ~ '-00002$' and (select doctor_license from c2) = 'ว.12345',
  'second number, licence reused');
select pg_temp.must_fail($$select public.issue_cert(jsonb_build_object('patient_id','00000000-0000-4000-8000-000000000101',
  'kind','general','rest_from','2026-12-10','rest_to','2026-12-01'))$$, '%check constraint%');
select pg_temp.must_fail($$select public.issue_cert(jsonb_build_object('patient_id','00000000-0000-4000-8000-000000000101',
  'visit_id',(select id from v1),'kind','bogus'))$$, '%check constraint%');
select pg_temp.must_fail($$update public.med_certs set diagnosis = 'x'$$, '%permission denied%');

select pg_temp.as_user(3);
select pg_temp.check((select count(*) from public.med_certs) = 2, 'nurse reads certificates');
select pg_temp.check(public.cert_printed((select id from c1)) = 1 and public.cert_printed((select id from c1)) = 2, 'prints counted');
select pg_temp.as_user(8);
select pg_temp.must_fail($$select public.void_cert((select id from c1), 'ผิด')$$, '%แพทย์ผู้ออก%');
select pg_temp.as_user(4);
select pg_temp.must_fail($$select public.void_cert((select id from c1), ' ')$$, '%เหตุผล%');
select public.void_cert((select id from c1), 'พิมพ์วันที่ผิด');
select pg_temp.check((select voided_at is not null from public.med_certs where id = (select id from c1)), 'issuing doctor voids');
select pg_temp.check(not exists (select 1 from public.visit_charges x join public.services s on s.id = x.service_id
  where x.visit_id = (select id from v1) and s.code = 'CERT'), 'voided certificate fee removed from the open visit');
select pg_temp.must_fail($$select public.cert_printed((select id from c1))$$, '%ยกเลิกแล้ว%');
select pg_temp.as_user(7);
select pg_temp.check((select count(*) from public.med_certs) = 0, 'porter cannot read certificates');
select pg_temp.as_user(9);
select pg_temp.check((select count(*) from public.med_certs) = 0, 'other clinic cannot read certificates');

-- ---------------------------------------------------------------- orders
select pg_temp.as_user(5);
select pg_temp.must_fail($$select public.order_service((select id from v1), 'physio', 'Gait training', null, 3)$$, '%เฉพาะแพทย์%');
select pg_temp.as_user(4);
create temp table pt as select * from public.order_service((select id from v1), 'physio', 'Gait training + balance', 'post-stroke', 3);
create temp table xr as select * from public.order_service((select id from v1), 'xray', 'Lumbar spine AP/Lat', 'LBP 3 wk', 5);
reset role; grant select on pt, xr to authenticated; set role authenticated;
select pg_temp.check((select sessions from xr) = 1, 'X-ray order is one session');

-- physio records sessions; the course closes itself at the last one
select pg_temp.as_user(6);
select pg_temp.must_fail($$select public.record_pt_session((select id from pt), 6, 4, 45, 'x', null)$$, '%ไม่มีสิทธิ์%');
select pg_temp.as_user(5);
select pg_temp.must_fail($$select public.report_xray((select id from xr), 'normal')$$, '%ไม่มีสิทธิ์%');
select (public.record_pt_session((select id from pt), 7, 5, 45, 'Gait training 20 min, balance 15 min', null)).session_no;
select pg_temp.check((select status from public.service_orders where id = (select id from pt)) = 'in_progress', 'course in progress');
select pg_temp.check((select visit_id from public.pt_sessions limit 1) = (select id from v1), 'session linked to today''s visit');
select pg_temp.check((select count(*) from public.visit_charges x join public.services s on s.id = x.service_id
  where x.visit_id = (select id from v1) and s.code = 'PT') = 1
  and (select charge_id from public.pt_sessions limit 1) is not null, 'session puts the PT fee on the visit');
select public.record_pt_session((select id from pt), 6, 4, 45, 'same', 'ดีขึ้น',
  '{"s":"อาการวันนี้: ดีขึ้น","o":" ","a":"ทนต่อการรักษา: ดี","p":"แผน: ทำต่อแผนเดิม"}');
select pg_temp.check((select subjective = 'อาการวันนี้: ดีขึ้น' and objective is null and assessment is not null and plan = 'แผน: ทำต่อแผนเดิม'
  from public.pt_sessions where session_no = 2), 'physio progress note S/O/A/P saved, blank part left empty');
select public.record_pt_session((select id from pt), 4, 2, 40, 'same', null);
select pg_temp.check((select status from public.service_orders where id = (select id from pt)) = 'done', 'course done after 3 sessions');
select pg_temp.check((select sum(x.qty) from public.visit_charges x join public.services s on s.id = x.service_id
  where x.visit_id = (select id from v1) and s.code = 'PT') = 3, 'one PT fee per session');
select pg_temp.must_fail($$select public.record_pt_session((select id from pt), 3, 2, 30, 'extra', null)$$, '%ปิดแล้ว%');
select pg_temp.must_fail($$select public.record_pt_session((select id from pt), 11, 2, 30, 'x', null)$$, '%ปิดแล้ว%');
-- physio adds a charge for its own work
select pg_temp.check(true, 'physio may add charges:');
insert into public.visit_charges (visit_id, service_id, qty, unit_price)
values ((select id from v1), (select id from public.services where code = 'PT'), 1, 0);

-- radiographer reports the X-ray
select pg_temp.as_user(6);
select pg_temp.must_fail($$select public.report_xray((select id from xr), '  ')$$, '%ผล%');
insert into storage.objects (bucket_id, name)
values ('patient-docs', '00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000101/xr1.jpg');
insert into public.patient_documents (clinic_id, patient_id, visit_id, order_id, kind, path, mime, size_bytes)
values ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101', (select id from v1), (select id from xr),
        'xray', '00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000101/xr1.jpg', 'image/jpeg', 5000);
select public.report_xray((select id from xr), 'Mild L4-5 disc space narrowing. No fracture.');
select pg_temp.check((select status = 'done' and result like 'Mild%' from public.service_orders where id = (select id from xr)),
  'X-ray reported and done');
select pg_temp.check((select count(*) from public.patient_documents where order_id = (select id from xr)) = 1, 'image attached to the order');
select pg_temp.must_fail($$insert into public.patient_documents (clinic_id, patient_id, order_id, kind, path, mime, size_bytes)
  values ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000102', (select id from xr), 'xray',
          '00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000102/xr2.jpg', 'image/jpeg', 5000)$$,
  '%ไม่ตรงกับผู้ป่วย%');

-- cancel needs a reason; closed orders cannot be cancelled
select pg_temp.as_user(4);
create temp table xr2 as select * from public.order_service((select id from v1), 'xray', 'CXR PA', null, 1);
reset role; grant select on xr2 to authenticated; set role authenticated;
select pg_temp.must_fail($$select public.cancel_order((select id from xr2), '')$$, '%เหตุผล%');
select public.cancel_order((select id from xr2), 'ผู้ป่วยไม่สะดวก');
select pg_temp.check((select status from public.service_orders where id = (select id from xr2)) = 'cancelled', 'order cancelled');
select pg_temp.must_fail($$select public.cancel_order((select id from xr), 'x')$$, '%ปิดแล้ว%');
select pg_temp.must_fail($$update public.service_orders set status = 'ordered'$$, '%permission denied%');

-- reading
select pg_temp.as_user(3);
select pg_temp.check((select count(*) from public.service_orders) = 3 and (select count(*) from public.pt_sessions) = 3,
  'nurse reads orders and sessions');
select pg_temp.as_user(7);
select pg_temp.check((select count(*) from public.service_orders) = 0 and (select count(*) from public.pt_sessions) = 0,
  'porter reads no orders');
select pg_temp.as_user(9);
select pg_temp.check((select count(*) from public.service_orders) = 0, 'other clinic reads no orders');
select pg_temp.must_fail($$select public.record_pt_session((select id from pt), 1, 1, 1, 'x', null)$$, '%ไม่พบคำสั่ง%');

-- ---------------------------------------------------------------- physio books the next session
select pg_temp.as_user(5);
create temp table slot as select c.day as d, (select x ->> 'time' from jsonb_array_elements(public.appt_day(c.day) -> 'slots') x limit 1) as t
  from public.appt_calendar(private.today() + 1, 14) c where c.closed is null and c.capacity > 0 limit 1;
insert into public.appointments (patient_id, appt_date, appt_time, via, reason, prep)
  select '00000000-0000-4000-8000-000000000101', d, t::time, 'T', 'กายภาพ', 'สวมเสื้อผ้าหลวมสบาย' from slot;
select pg_temp.check((select count(*) from public.appointments where reason = 'กายภาพ') = 1, 'physio books the next session');
-- a patient on LINE gets the confirmation, but physio cannot write messages directly
reset role; update public.patients set line_name = 'ทดสอบ' where id = '00000000-0000-4000-8000-000000000103'; set role authenticated;
insert into public.appointments (patient_id, appt_date, appt_time, via, reason)
  select '00000000-0000-4000-8000-000000000103', d, t::time, 'T', 'กายภาพ LINE' from slot;
select pg_temp.check((select count(*) from public.line_messages m join public.appointments a on a.id = m.appointment_id where a.reason = 'กายภาพ LINE') = 1,
  'booking by physio confirms over LINE');
select pg_temp.must_fail($$insert into public.line_messages (clinic_id, patient_id, body)
  values ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000103', 'x')$$, '%row-level security%');
create temp table slot2 as select c.day as d, (select x ->> 'time' from jsonb_array_elements(public.appt_day(c.day) -> 'slots') x limit 1) as t
  from public.appt_calendar((select d + 1 from slot), 14) c where c.closed is null and c.capacity > 0 limit 1;
select pg_temp.as_user(6);
update public.appointments set status = 'cancelled' where reason = 'กายภาพ';
select pg_temp.check((select status from public.appointments where reason = 'กายภาพ') = 'booked', 'radiology cannot cancel');
select pg_temp.must_fail($$select public.reschedule_appointment((select id from public.appointments where reason = 'กายภาพ'), (select d from slot2), (select t::time from slot2))$$, '%ไม่มีสิทธิ์%');
select pg_temp.as_user(5);
select public.reschedule_appointment((select id from public.appointments where reason = 'กายภาพ'), (select d from slot2), (select t::time from slot2));
select pg_temp.check((select appt_date from public.appointments where reason = 'กายภาพ' and status = 'booked') = (select d from slot2), 'physio moves an appointment');
update public.appointments set status = 'cancelled', cancel_reason = 'x' where reason = 'กายภาพ' and status = 'booked';
select pg_temp.check((select count(*) from public.appointments where reason = 'กายภาพ' and status = 'booked') = 0, 'physio cancels an appointment');
-- LINE patient: move and cancel tell the patient too
select public.reschedule_appointment((select id from public.appointments where reason = 'กายภาพ LINE'), (select d from slot2), (select t::time from slot2));
update public.appointments set status = 'cancelled' where reason = 'กายภาพ LINE' and status = 'booked';
select pg_temp.check((select count(*) from public.line_messages where patient_id = '00000000-0000-4000-8000-000000000103' and (body like 'เลื่อนนัด%' or body like 'ยกเลิกนัด%')) = 2, 'patient is told of both');
select pg_temp.as_user(6);
select pg_temp.must_fail($$insert into public.appointments (patient_id, appt_date, appt_time, via)
  select '00000000-0000-4000-8000-000000000102', d, t::time, 'T' from slot$$, '%row-level security%');

reset role;
rollback;
\echo CERT AND ORDER TESTS PASSED
