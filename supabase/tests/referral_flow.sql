-- Referral letters.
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

create function pg_temp.ref(x jsonb) returns jsonb language sql as $$ select jsonb_build_object(
  'patient_id','00000000-0000-4000-8000-000000000101','visit_id',(select id from v1),'urgency','urgent','purpose','treat',
  'to_kind','hospital','to_name',' รพ.ทดสอบ ','transport','self','reason','ต้องตรวจ MRI','diagnosis','Migraine') || x $$;
reset role; grant execute on all functions in schema pg_temp to authenticated;
insert into public.patient_allergies (clinic_id, patient_id, agent, reaction)
  select clinic_id, '00000000-0000-4000-8000-000000000101', 'd:' || code, 'ใจสั่น' from public.drugs
   where clinic_id = '00000000-0000-4000-8000-000000000001' order by id limit 1;
set role authenticated;
select pg_temp.as_user(3);
select pg_temp.must_fail($$select public.issue_referral(pg_temp.ref('{"doctor_license":"1"}'))$$, '%เฉพาะแพทย์%');
select pg_temp.as_user(4);
select pg_temp.must_fail($$select public.issue_referral(pg_temp.ref('{}'))$$, '%ใบอนุญาต%');
select pg_temp.must_fail($$select public.issue_referral(pg_temp.ref('{"to_name":" "}'))$$, '%ปลายทาง%');
select pg_temp.must_fail($$select public.issue_referral(pg_temp.ref('{"reason":""}'))$$, '%เหตุผล%');
select pg_temp.must_fail($$select public.issue_referral(pg_temp.ref('{"diagnosis":null}'))$$, '%วินิจฉัย%');
create temp table n0 as select count(*) k from public.visit_charges;
create temp table r1 as select * from public.issue_referral(pg_temp.ref('{"doctor_license":"ว.12345","allergies":"ไม่แพ้"}'));
create temp table r2 as select * from public.issue_referral(pg_temp.ref('{"visit_id":null,"to_kind":"clinic"}'));
reset role; grant select on r1, r2 to authenticated; set role authenticated;
select pg_temp.check((select ref_no ~ '^RF\d{2}-00001$' and to_name = 'รพ.ทดสอบ' from r1), 'numbered, name trimmed');
select pg_temp.check((select ref_no ~ '-00002$' and doctor_license = 'ว.12345' and visit_id is null from r2), 'second number, licence remembered');
select pg_temp.check((select allergies = 'กลุ่ม ' || (select name from public.drug_groups where code = 'penicillin') || ' (ผื่นลมพิษ), '
  || (select name from public.drugs order by id limit 1) || ' (ใจสั่น)' from r1), 'allergies by name, from the record, not the form');
select pg_temp.check((select k from n0) = (select count(*) from public.visit_charges), 'no fee added');
select pg_temp.must_fail($$select public.issue_referral(pg_temp.ref('{"urgency":"x"}'))$$, '%check constraint%');
select pg_temp.must_fail($$select public.issue_referral(pg_temp.ref('{"patient_id":"00000000-0000-4000-8000-000000000102"}'))$$, '%ไม่ตรงกับผู้ป่วย%');
select pg_temp.must_fail($$update public.referrals set reason = 'x'$$, '%permission denied%');
select pg_temp.must_fail($$select * from public.referral_counters$$, '%permission denied%');
select pg_temp.as_user(3);
select pg_temp.check((select count(*) from public.referrals) = 2, 'nurse reads');
select pg_temp.check(public.referral_printed((select id from r1)) = 1 and public.referral_printed((select id from r1)) = 2, 'prints counted');
select pg_temp.must_fail($$select public.void_referral((select id from r1), 'x')$$, '%เฉพาะแพทย์ผู้ออก%');
select pg_temp.as_user(8);
select pg_temp.must_fail($$select public.void_referral((select id from r1), 'x')$$, '%เฉพาะแพทย์ผู้ออก%');
select pg_temp.as_user(7);
select pg_temp.check((select count(*) from public.referrals) = 0, 'porter sees none');
select pg_temp.as_user(9);
select pg_temp.check((select count(*) from public.referrals) = 0, 'other clinic sees none');
select pg_temp.must_fail($$select public.issue_referral(pg_temp.ref('{"visit_id":null,"doctor_license":"2"}'))$$, '%ไม่พบผู้ป่วย%');
select pg_temp.must_fail($$select public.referral_printed((select id from r1))$$, '%ไม่พบ%');
select pg_temp.as_user(4);
select pg_temp.must_fail($$select public.void_referral((select id from r1), ' ')$$, '%เหตุผล%');
select public.void_referral((select id from r1), 'เปลี่ยนโรงพยาบาล');
select pg_temp.must_fail($$select public.referral_printed((select id from r1))$$, '%ยกเลิกแล้ว%');
reset role;
select 'REFERRAL TESTS PASSED';
rollback;
