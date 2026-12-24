-- Drug list page, editing a patient, allergies after registration.
-- Run after migrations + seed.sql.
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
begin if ok is not true then raise exception 'FAIL: %', label; end if; raise notice 'PASS %', label; end $$;


-- ---------------- drugs ----------------
set role authenticated; select pg_temp.as_user(4);
select pg_temp.must_fail($$insert into public.drugs (code,name,unit,grp,price) values ('X1','X','เม็ด','other',1)$$, '%row-level security%');
select pg_temp.as_user(5);
insert into public.drugs (code,name,unit,grp,price) values ('LEV500','Levetiracetam 500 mg','เม็ด','anticonvulsant',18.5),('VPA200','Valproate 200 mg','เม็ด','anticonvulsant',6);
select pg_temp.check((select count(*) from public.drugs where code in ('LEV500','VPA200') and active) = 2, 'pharmacist adds drugs');
select pg_temp.must_fail($$insert into public.drugs (code,name,unit,grp,price) values ('LEV2',' levetiracetam 500 MG ','เม็ด','other',1)$$, '%drugs_name_key%');
select pg_temp.must_fail($$insert into public.drugs (code,name,unit,grp,price) values ('LE-V','y','เม็ด','other',1)$$, '%drugs_code_check%');
select pg_temp.must_fail($$insert into public.drugs (code,name,unit,grp,price,barcode) values ('BC1','bc','เม็ด','other',1,'8850001000011')$$, '%drugs_barcode_key%');
select pg_temp.must_fail($$update public.drugs set code = 'LEVX' where code = 'LEV500'$$, '%เปลี่ยนรหัสยาไม่ได้%');
update public.drugs set price = 20, reorder_level = 100 where code = 'LEV500';
select pg_temp.check((select price from public.drugs where code = 'LEV500') = 20, 'price changed');
select public.receive_stock((select id from public.drugs where code='LEV500'), 'A', (private.today()+400), 500);
select public.receive_stock((select id from public.drugs where code='VPA200'), 'A', (private.today()+400), 500);

-- ---------------- patient details ----------------
select pg_temp.must_fail($$select public.update_patient('00000000-0000-4000-8000-000000000104','x','F',null,'cash',null,null,null,null)$$, '%ไม่มีสิทธิ์%');
select pg_temp.as_user(9);
select pg_temp.must_fail($$select public.update_patient('00000000-0000-4000-8000-000000000104','x','F',null,'cash',null,null,null,null)$$, '%ไม่พบผู้ป่วย%');
select pg_temp.must_fail($$select public.add_allergy('00000000-0000-4000-8000-000000000104','g:sulfa','ผื่น')$$, '%ไม่พบผู้ป่วย%');
select pg_temp.as_user(2);
create temp table o as select * from public.patients where id = '00000000-0000-4000-8000-000000000104';
select pg_temp.check((select (u.full_name, u.phone, u.address, u.contact_phone) = ('ชื่อใหม่ ทดสอบ','081','บ้าน','082') and u.hn = (select hn from o)
  from public.update_patient('00000000-0000-4000-8000-000000000104',' ชื่อใหม่ ทดสอบ ',(select sex from o),'081','cash',' บ้าน ','ลูก','บุตร','082') u), 'details edited, HN kept');
select pg_temp.check((select full_name from public.patient_id_history where patient_id = '00000000-0000-4000-8000-000000000104') = (select full_name from o), 'old name kept');
select pg_temp.must_fail($$select public.update_patient('00000000-0000-4000-8000-000000000104',' ','F',null,'cash',null,null,null,null)$$, '%ชื่อ%');

-- ---------------- allergies ----------------
create temp table v as select * from public.open_visit('00000000-0000-4000-8000-000000000104', 'A');
select pg_temp.as_user(4);
delete from public.patient_allergies where patient_id = '00000000-0000-4000-8000-000000000104';
select pg_temp.as_user(3);
select public.remove_allergy(id, 'เริ่มทดสอบ') from public.patient_allergies where patient_id = '00000000-0000-4000-8000-000000000104';
select public.confirm_no_allergy('00000000-0000-4000-8000-000000000104');
update public.visits set esi=4, sys=120, dia=80, pulse=72, temp=36.8, spo2=99, chief_complaint='ชัก', status='doctor' where id = (select id from v);
select pg_temp.as_user(4);
insert into public.visit_diagnoses (visit_id, icd_code) select id, 'R51' from v;
create function pg_temp.rx(c text) returns void language sql as $$ insert into public.prescriptions (visit_id, drug_id, dose, freq, days, meal, qty) select (select id from v), id, 1, 'BID', 5, 'pc', 10 from public.drugs where code = c $$;
select pg_temp.rx('LEV500'); select pg_temp.rx('VPA200');
select pg_temp.check((select count(*) from public.prescriptions where visit_id = (select id from v)) = 2, 'two anticonvulsants need no reason');
select pg_temp.rx('IBU400');
select pg_temp.must_fail($$select pg_temp.rx('DICLO25')$$, '%ซ้ำซ้อน%');
delete from public.prescriptions where visit_id = (select id from v) and drug_id = (select id from public.drugs where code='IBU400');
select pg_temp.as_user(5); update public.drugs set active = false where code = 'ORS'; select pg_temp.as_user(4);
select pg_temp.must_fail($$select pg_temp.rx('ORS')$$, '%เลิกใช้%');
update public.visits set status='payment' where id = (select id from v);
select pg_temp.as_user(6);
select pg_temp.must_fail($$select public.add_allergy('00000000-0000-4000-8000-000000000104','g:sulfa','ผื่น')$$, '%ไม่มีสิทธิ์%');
select public.open_shift(0);
select public.pay_visit((select id from v), jsonb_build_array(jsonb_build_object('method','cash','amount', 150 + 200 + 60)));
select pg_temp.as_user(2);
select pg_temp.must_fail($$select public.add_allergy('00000000-0000-4000-8000-000000000104','g:other','ผื่น')$$, '%เลือกยา%');
select pg_temp.must_fail($$select public.add_allergy('00000000-0000-4000-8000-000000000104','d:NOPE','ผื่น')$$, '%เลือกยา%');
select pg_temp.must_fail($$select public.add_allergy('00000000-0000-4000-8000-000000000104','t:  ','ผื่น')$$, '%เลือกยา%');
select pg_temp.must_fail($$select public.add_allergy('00000000-0000-4000-8000-000000000104',null,'ผื่น')$$, '%เลือกยา%');
select pg_temp.must_fail($$select public.add_allergy('00000000-0000-4000-8000-000000000104','g:sulfa',' ')$$, '%อาการ%');
select pg_temp.check(public.add_allergy('00000000-0000-4000-8000-000000000104','t: Phenytoin ','ผื่นทั้งตัว') is null, 'free text allergy');
select pg_temp.check((select allergy_status from public.patients where id = '00000000-0000-4000-8000-000000000104') = 'yes', 'status turns to yes by itself');
select pg_temp.must_fail($$select public.add_allergy('00000000-0000-4000-8000-000000000104','t:phenytoin','ผื่น')$$, '%อยู่แล้ว%');
select pg_temp.must_fail($$update public.patients set allergy_status = 'none' where id = '00000000-0000-4000-8000-000000000104'$$, '%มีรายการแพ้ยา%');
select pg_temp.must_fail($$select public.remove_allergy((select max(id) from public.patient_allergies), 'ผิดคน')$$, '%เฉพาะพยาบาล%');
select pg_temp.check((select string_agg(level, ',') from public.check_rx((select id from v), (select id from public.drugs where code='PARA500'), 1) where message like '%Phenytoin%') = 'info', 'free text shown when prescribing');
select pg_temp.as_user(5);
select pg_temp.check(public.add_allergy('00000000-0000-4000-8000-000000000104','d:LEV500','หงุดหงิดมาก') like 'Levetiracetam%', 'warns: already prescribed');
select pg_temp.must_fail($$select public.dispense_visit((select id from v), (select hn from v join public.patients p on p.id = v.patient_id), (select extract(year from dob)::int + 543 from public.patients where id = '00000000-0000-4000-8000-000000000104'))$$, '%ห้ามจ่าย Levetiracetam%');
select pg_temp.must_fail($$select public.remove_allergy((select max(id) from public.patient_allergies), ' ')$$, '%เหตุผล%');
select public.remove_allergy((select id from public.patient_allergies where agent = 'd:LEV500'), 'บันทึกผิดคน');
select pg_temp.check((select reason from public.patient_allergy_log where action = 'remove' and agent = 'd:LEV500') = 'บันทึกผิดคน', 'removal kept with its reason');
select pg_temp.check(public.dispense_visit((select id from v), (select hn from o), (select extract(year from dob)::int + 543 from o)), 'dispensed after the correction');
select pg_temp.must_fail($$select public.confirm_no_allergy('00000000-0000-4000-8000-000000000104')$$, '%มีรายการแพ้ยา%');
select pg_temp.must_fail($$insert into public.patient_allergy_log (clinic_id, patient_id, action) select clinic_id, id, 'none' from o$$, '%permission denied%');
select pg_temp.as_user(4);
select pg_temp.check((select allergies from public.issue_referral(jsonb_build_object('patient_id','00000000-0000-4000-8000-000000000104','urgency','routine','purpose','treat','to_kind','hospital','to_name','รพ','transport','self','reason','x','diagnosis','x','doctor_license','1'))) = 'Phenytoin (ผื่นทั้งตัว)', 'free text on the referral letter');
select pg_temp.as_user(9);
select pg_temp.check((select count(*) from public.patient_allergy_log) = 0, 'other clinics see no changes');
reset role;
select 'DRUG AND PATIENT EDIT TESTS PASSED';
rollback;
