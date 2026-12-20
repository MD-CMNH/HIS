-- End-to-end test of the clinic schema: runs the whole patient flow as
-- each staff role and checks that forbidden actions are rejected.
-- Run against a scratch database after migrations + seed.sql
-- (locally it needs auth.users, auth.uid() and the anon/authenticated roles).
\set ON_ERROR_STOP 1
\set QUIET 1

begin;

insert into auth.users (id, email) values
 ('10000000-0000-4000-8000-000000000001','admin@test'),('10000000-0000-4000-8000-000000000002','recep@test'),
 ('10000000-0000-4000-8000-000000000003','nurse@test'),('10000000-0000-4000-8000-000000000004','doc@test'),
 ('10000000-0000-4000-8000-000000000005','pharm@test'),('10000000-0000-4000-8000-000000000006','cash@test'),
 ('10000000-0000-4000-8000-000000000009','other@test');
insert into public.clinics (id, name) values ('00000000-0000-4000-8000-000000000002', 'คลินิกอื่น');
insert into public.staff (user_id, clinic_id, role, display_name) values
 ('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','admin','ผู้ดูแลระบบ'),
 ('10000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','reception','จนท.เวชระเบียน'),
 ('10000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000001','nurse','พยาบาล ก.'),
 ('10000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000001','doctor','นพ.ทดสอบ'),
 ('10000000-0000-4000-8000-000000000005','00000000-0000-4000-8000-000000000001','pharmacist','ภก.ทดสอบ'),
 ('10000000-0000-4000-8000-000000000006','00000000-0000-4000-8000-000000000001','cashier','จนท.การเงิน'),
 ('10000000-0000-4000-8000-000000000009','00000000-0000-4000-8000-000000000002','admin','แอดมินคลินิกอื่น');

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

-- ---------------- reception ----------------
set role authenticated; select pg_temp.as_user(2);
select pg_temp.must_fail($$select public.register_patient('1234567890123','x','1990-01-01','M',null,'cash','none')$$, '%cid_check%');
select pg_temp.must_fail($$select public.register_patient('1100100100012','นายทดสอบ ใหม่','1990-01-01','M',null,'cash','yes','[]')$$, '%อย่างน้อย 1%');
select pg_temp.must_fail($$insert into public.patients (cid, full_name, dob, sex, allergy_status) values ('1100100100012','x','1990-01-01','M',null)$$, '%allergy_status%');
create temp table t_new as select * from public.register_patient('1100100100012','นายทดสอบ ใหม่','1990-01-01','M','080','cash','yes','[{"agent":"g:sulfa","reaction":"ผื่น"}]', 'ทดสอบ', false);
select pg_temp.check((select hn from t_new) ~ '^\d{6}$' and (select hn from t_new) > '000105', 'new patient gets a new 6-digit HN');
create temp table t_v as select * from public.open_visit('00000000-0000-4000-8000-000000000101', 'A');
select pg_temp.check((select queue_no from t_v) = 'A001', 'first walk-in queue number is A001');
select pg_temp.check((select id from public.open_visit('00000000-0000-4000-8000-000000000101','K')) = (select id from t_v), 'same patient same day gets the existing visit');
select pg_temp.must_fail(format($$update public.visits set status='doctor' where id=%L$$, (select id from t_v)), '%ไม่อนุญาตให้เปลี่ยนสถานะ%');

-- ---------------- nurse ----------------
select pg_temp.as_user(3);
select pg_temp.must_fail(format($$update public.visits set status='doctor' where id=%L$$, (select id from t_v)), '%สัญญาณชีพ%');
update public.visits set esi=3, weight=60, sys=130, dia=80, pulse=80, temp=37, rr=18, spo2=98, chief_complaint='ปวดหลัง', status='doctor'
 where id = (select id from t_v);
select pg_temp.must_fail(format($$update public.visits set soap_s='x' where id=%L$$, (select id from t_v)), '%เฉพาะแพทย์%');
select pg_temp.must_fail(format($$insert into public.prescriptions (visit_id, drug_id, dose, freq, days, qty) select %L, id, 1,'OD',1,1 from public.drugs where code='PARA500'$$, (select id from t_v)), '%');

-- ---------------- doctor ----------------
select pg_temp.as_user(4);
update public.visits set soap_s='ปวดหลัง 3 วัน', soap_a='Low back pain' where id = (select id from t_v);
select pg_temp.must_fail(format($$update public.visits set status='payment' where id=%L$$, (select id from t_v)), '%วินิจฉัย%');
insert into public.visit_diagnoses (visit_id, icd_code) select id, 'M54.5' from t_v;
select pg_temp.check((select count(*) from public.check_rx((select id from t_v), (select id from public.drugs where code='AMOX500'), 15) where level='hard') = 1, 'check_rx: penicillin allergy is a hard stop');
select pg_temp.check((select count(*) from public.check_rx((select id from t_v), (select id from public.drugs where code='CEPH500'), 15) where level='soft') = 1, 'check_rx: cephalosporin is a cross-reactivity warning');
select pg_temp.must_fail(format($$insert into public.prescriptions (visit_id, drug_id, dose, freq, days, qty, override_reason) select %L, id, 1,'TID',5,15,'ต้องใช้' from public.drugs where code='AMOX500'$$, (select id from t_v)), 'HARD_STOP%');
select pg_temp.must_fail(format($$insert into public.prescriptions (visit_id, drug_id, dose, freq, days, qty) select %L, id, 1,'OD',5,5 from public.drugs where code='IBU400'$$, (select id from t_v)), 'NEED_REASON: ยาตีกัน%');
insert into public.prescriptions (visit_id, drug_id, dose, freq, days, qty, override_reason)
 select (select id from t_v), id, 1, 'OD', 5, 5, 'ปวดมาก ใช้ระยะสั้น' from public.drugs where code='IBU400';
insert into public.prescriptions (visit_id, drug_id, dose, freq, days, meal, qty)
 select (select id from t_v), id, 1, 'PRN', 3, 'any', 9 from public.drugs where code='PARA500';
insert into public.drug_alerts (visit_id, drug_id, level, message, action, reason)
 select (select id from t_v), id, 'soft', 'ยาตีกัน', 'overridden', 'ปวดมาก ใช้ระยะสั้น' from public.drugs where code='IBU400';
select pg_temp.must_fail(format($$update public.visits set status='pharmacy' where id=%L$$, (select id from t_v)), '%ไม่อนุญาต%');
update public.visits set status='payment' where id = (select id from t_v);
select pg_temp.must_fail(format($$delete from public.prescriptions where visit_id=%L$$, (select id from t_v)), '%ระหว่างการตรวจ%');

-- ---------------- cashier (pay first) ----------------
select pg_temp.as_user(5);
select pg_temp.must_fail(format($$select public.dispense_visit(%L, '000101', 2495)$$, (select id from t_v)), '%ไม่ได้อยู่ที่ห้องยา%');
select pg_temp.as_user(6);
select pg_temp.must_fail(format($$update public.visits set status='pharmacy' where id=%L$$, (select id from t_v)), '%ชำระเงินก่อน%');
select pg_temp.must_fail(format($$select public.pay_visit(%L, '[{"method":"cash","amount":169}]')$$, (select id from t_v)), '%เปิดกะ%');
select public.open_shift(500);
create temp table t_b as select * from public.pay_visit((select id from t_v), '[{"method":"cash","amount":169,"tendered":200}]');
select pg_temp.check((select total from t_b) = 150 + 5*2 + 9*1, 'bill = fee 150 + ibuprofen 10 + paracetamol 9');
select pg_temp.check((select copay from t_b) = 169 and (select paid from t_b) = 169, 'no payer contract set up: civil-servant patient pays in full');
select pg_temp.check((select count(*) from public.bill_items where bill_id=(select id from t_b)) = 3, 'three bill lines');
select pg_temp.check((select status from public.visits where id=(select id from t_v)) = 'pharmacy', 'paid visit with medicine goes on to the pharmacy');

-- ---------------- pharmacist ----------------
select pg_temp.as_user(5);
select pg_temp.check(not public.dispense_visit((select id from t_v), '000102', 2495), 'wrong identity: not dispensed');
select pg_temp.check((select count(*) from public.incidents where kind='near_miss_identity') = 1, 'wrong identity recorded as near miss');
select pg_temp.check((select status from public.visits where id=(select id from t_v)) = 'pharmacy', 'visit still at pharmacy after failed check');
select pg_temp.check(public.dispense_visit((select id from t_v), '000101', 2495), 'correct HN + birth year: dispensed');
select pg_temp.check((select qty from public.drug_lots l join public.drugs d on d.id=l.drug_id where d.code='IBU400' and l.lot='IBU24A') = 35, 'FEFO: took from the lot expiring first');
select pg_temp.check((select qty from public.drug_lots l join public.drugs d on d.id=l.drug_id where d.code='IBU400' and l.lot='IBU25B') = 300, 'FEFO: later lot untouched');
select pg_temp.check((select status from public.visits where id=(select id from t_v)) = 'done', 'medicine handed over: visit done');
select pg_temp.must_fail($$select public.receive_stock((select id from public.drugs where code='ORS'), 'X1', current_date - 1, 10)$$, '%หมดอายุ%');
select public.receive_stock((select id from public.drugs where code='ORS'), 'ORS26C', current_date + 500, 50);

-- ---------------- cashier ----------------
select pg_temp.as_user(6);
select pg_temp.must_fail($$select public.receive_stock((select id from public.drugs where code='ORS'), 'X2', current_date + 100, 10)$$, '%เฉพาะเภสัชกร%');

-- ---------------- appointments + LINE outbox ----------------
select pg_temp.as_user(2);
insert into public.appointments (patient_id, appt_date, appt_time, via) values ('00000000-0000-4000-8000-000000000104', current_date + 1, '09:00', 'L');
select pg_temp.must_fail($$insert into public.appointments (patient_id, appt_date, appt_time, via) values ('00000000-0000-4000-8000-000000000104', current_date + 1, '10:00', 'L')$$, '%มีนัดวันนั้น%');
select pg_temp.must_fail($$insert into public.appointments (patient_id, appt_date, appt_time, via) values ('00000000-0000-4000-8000-000000000105', current_date + 1, '09:10', 'L')$$, '%ไม่ตรงกับรอบ%');
insert into public.appointments (patient_id, appt_date, appt_time, via) values
 ('00000000-0000-4000-8000-000000000102', current_date + 1, '09:00', 'T'),
 ('00000000-0000-4000-8000-000000000103', current_date + 1, '09:00', 'L');
select pg_temp.must_fail($$insert into public.appointments (patient_id, appt_date, appt_time, via) values ('00000000-0000-4000-8000-000000000105', current_date + 1, '09:00', 'L')$$, '%เต็ม%');
select pg_temp.check((select count(*) from public.line_messages where patient_id='00000000-0000-4000-8000-000000000104') = 1, 'booking confirmation queued for LINE');
select pg_temp.check((select count(*) from public.line_messages where patient_id='00000000-0000-4000-8000-000000000101') = 0, 'no LINE messages for patient without LINE');
create temp table t_v2 as select * from public.open_visit('00000000-0000-4000-8000-000000000103', 'K');
select pg_temp.as_user(3);
update public.visits set called_at = now() where id = (select id from t_v2);
select pg_temp.check((select count(*) from public.line_messages where patient_id='00000000-0000-4000-8000-000000000103' and body like 'ถึงคิว K001%') = 1, 'calling a queue sends a LINE message');

-- ---------------- isolation + audit ----------------
select pg_temp.as_user(9);
select pg_temp.check((select count(*) from public.patients) = 0, 'other clinic sees none of our patients');
select pg_temp.check((select count(*) from public.visits) = 0, 'other clinic sees none of our visits');
select pg_temp.as_user(3);
select pg_temp.check((select count(*) from public.audit_log) = 0, 'nurse cannot read the audit log');
select pg_temp.must_fail($$delete from public.audit_log$$, '%permission denied%');
select public.log_patient_view('00000000-0000-4000-8000-000000000101', 'triage');
select pg_temp.as_user(1);
select pg_temp.check((select count(*) from public.audit_log where patient_id='00000000-0000-4000-8000-000000000101') >= 8, 'admin sees the full trail for the patient');
select pg_temp.check((select count(*) from public.queue_today) = 2, 'queue_today lists today''s visits');
reset role;

-- patient left while waiting for the doctor: reception cancels without a diagnosis
set role authenticated; select pg_temp.as_user(3);
update public.visits set esi=4, sys=120, dia=80, pulse=72, temp=36.8, spo2=99, chief_complaint='เวียนหัว', status='doctor'
 where id = (select id from t_v2);
select pg_temp.as_user(2);
update public.visits set status = 'cancelled' where id = (select id from t_v2);
select pg_temp.check((select status from public.visits where id = (select id from t_v2)) = 'cancelled', 'reception cancels a visit waiting for the doctor');
reset role;

set role anon;
select pg_temp.must_fail($$select * from public.patients$$, '%permission denied%');
reset role;

-- ---------------- background job ----------------
alter table public.appointments disable trigger appointments_guard;
insert into public.appointments (clinic_id, patient_id, appt_date, appt_time, via)
values ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000105', private.today(), (private.local_now() - interval '1 hour')::time, 'L');
alter table public.appointments enable trigger appointments_guard;
select private.process_queue_events();
select pg_temp.check((select status from public.appointments where patient_id='00000000-0000-4000-8000-000000000105' and appt_date=private.today()) = 'noshow', 'late appointment released as no-show');
select pg_temp.check((select count(*) from public.line_messages where patient_id='00000000-0000-4000-8000-000000000105' and body like 'เลยเวลานัด%') = 1, 'no-show message queued');

-- ---------------- pay first: void while waiting for medicine ----------------
set role authenticated; select pg_temp.as_user(2);
create temp table t_v4 as select * from public.open_visit('00000000-0000-4000-8000-000000000104', 'A');
reset role; grant select on t_v4 to authenticated; set role authenticated;
select pg_temp.as_user(3);
update public.visits set esi=4, sys=120, dia=80, pulse=72, temp=36.8, spo2=99, chief_complaint='ปวดหัว', status='doctor' where id = (select id from t_v4);
select pg_temp.as_user(4);
insert into public.visit_diagnoses (visit_id, icd_code) select id, 'R51' from t_v4;
insert into public.prescriptions (visit_id, drug_id, dose, freq, days, meal, qty)
 select (select id from t_v4), id, 1, 'PRN', 3, 'any', 9 from public.drugs where code='PARA500';
update public.visits set status='payment' where id = (select id from t_v4);
select pg_temp.check((select count(*) from public.line_messages where patient_id='00000000-0000-4000-8000-000000000104' and body like '%แพทย์ตรวจเสร็จแล้ว เชิญชำระเงิน%') = 1, 'LINE: doctor done, please pay');
select pg_temp.as_user(6);
create temp table t_b4 as select * from public.pay_visit((select id from t_v4), '[{"method":"cash","amount":159}]');
select pg_temp.check((select status from public.visits where id=(select id from t_v4)) = 'pharmacy', 'paid: on to the pharmacy');
select pg_temp.must_fail(format($$insert into public.visit_charges (visit_id, service_id) select %L, id from public.services where code='CERT'$$, (select id from t_v4)), '%ออกใบเสร็จแล้ว%');
select pg_temp.check((select count(*) from public.line_messages where patient_id='00000000-0000-4000-8000-000000000104' and body like '%ชำระเงินเรียบร้อย กรุณารอรับยา%') = 1, 'LINE: paid, wait for medicine');
select pg_temp.must_fail(format($$update public.visits set status='doctor' where id=%L$$, (select id from t_v4)), '%ไม่อนุญาต%');
select public.void_bill((select id from t_b4), 'แพทย์ขอเปลี่ยนยา');
select pg_temp.check((select status from public.visits where id=(select id from t_v4)) = 'payment', 'void at the pharmacy: back to payment');
update public.visits set status='doctor' where id = (select id from t_v4);
select pg_temp.check((select status from public.visits where id=(select id from t_v4)) = 'doctor', 'cashier sends it back to the doctor to change the prescription');
reset role;

\echo ALL TESTS PASSED
rollback;
