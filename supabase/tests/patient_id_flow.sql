-- Identity documents: four types, duplicate check, documents added later,
-- kiosk by HN. Run after migrations + seed.sql.
\set ON_ERROR_STOP 1
\set QUIET 1
begin;
insert into auth.users (id, email) values
 ('10000000-0000-4000-8000-000000000002','recep@test'),('10000000-0000-4000-8000-000000000005','cash@test'),
 ('10000000-0000-4000-8000-000000000006','tv@test'),('10000000-0000-4000-8000-000000000008','recep2@test');
insert into public.clinics (id, name) values ('00000000-0000-4000-8000-000000000002', 'คลินิกอื่น');
insert into public.staff (user_id, clinic_id, role, display_name) values
 ('10000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','reception','จนท.เวชระเบียน'),
 ('10000000-0000-4000-8000-000000000005','00000000-0000-4000-8000-000000000001','cashier','การเงิน'),
 ('10000000-0000-4000-8000-000000000006','00000000-0000-4000-8000-000000000001','display','จอ'),
 ('10000000-0000-4000-8000-000000000008','00000000-0000-4000-8000-000000000002','reception','คลินิกอื่น');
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
create function pg_temp.reg(nm text, d date, args text) returns public.patients language plpgsql as $$
declare r public.patients;
begin
  execute format('select * from public.register_patient(p_full_name => %L, p_dob => %L, p_sex => ''M'', p_rights => ''cash'', p_allergy_status => ''none'', %s)', nm, d,
    args || case when args like '%p_cid%' then '' else ', p_cid => null' end || case when args like '%p_phone%' then '' else ', p_phone => null' end) into r;
  return r;
end $$;
grant execute on all functions in schema pg_temp to authenticated;

set role authenticated; select pg_temp.as_user(2);
-- pink / leading 0
select pg_temp.check((pg_temp.reg('Aung Min','1990-02-03', $$p_id_type=>'pink', p_cid=>'0012345678909'$$)).cid = '0012345678909', 'ID starting with 0 accepted');
select pg_temp.must_fail($$select pg_temp.reg('Ko Ko','1991-02-03', 'p_id_type=>''pink'', p_cid=>''0012345678901''')$$, '%cid_check%');
select pg_temp.check((pg_temp.reg('Ko Ko','1991-02-03', $$p_id_type=>'pink', p_cid=>'0012345678901', p_id_confirmed=>true$$)).id_confirmed, 'bad checksum accepted once confirmed');
select pg_temp.must_fail($$select pg_temp.reg('Zaw','1992-02-03', 'p_id_type=>''pink'', p_cid=>''1234567890123'', p_id_confirmed=>true')$$, '%cid_check%');
select pg_temp.must_fail($$select pg_temp.reg('Zaw','1992-02-03', 'p_id_type=>''thai'', p_cid=>''0012345678902'', p_id_confirmed=>true')$$, '%cid_check%');
select pg_temp.must_fail($$select pg_temp.reg('Zaw','1992-02-03', 'p_id_type=>''thai'', p_cid=>null')$$, '%cid_check%');
select pg_temp.must_fail($$select pg_temp.reg('Zaw','1992-02-03', 'p_id_type=>''pink'', p_cid=>''0012345678909''')$$, '%patients_clinic_id_cid_key%');
-- passport
select pg_temp.check((pg_temp.reg('John Smith','1970-05-06', $$p_id_type=>'passport', p_passport_no=>'ab 123-4567', p_passport_country=>'gb'$$)).passport_no = 'AB1234567', 'passport stored normalised');
select pg_temp.must_fail($$select pg_temp.reg('Paul Jones','1975-05-06', 'p_id_type=>''passport'', p_passport_no=>''AB1234567'', p_passport_country=>''GB''')$$, '%patients_passport_key%');
select pg_temp.check((pg_temp.reg('Hans Muller','1976-05-06', $$p_id_type=>'passport', p_passport_no=>'AB1234567', p_passport_country=>'DE'$$)).id is not null, 'same number, other country is fine');
select pg_temp.must_fail($$select pg_temp.reg('Paul Jones','1975-05-06', 'p_id_type=>''passport'', p_passport_no=>''AB1234568''')$$, '%passport_check%');
-- none
select pg_temp.must_fail($$select pg_temp.reg('นายไม่มี บัตร','1980-01-01', 'p_id_type=>''none''')$$, '%no_id_reason_check%');
select pg_temp.must_fail($$select pg_temp.reg('นายไม่มี บัตร','1980-01-01', 'p_id_type=>''none'', p_no_id_reason=>''forgot'', p_cid=>''1100100100012''')$$, '%cid_check%');
select pg_temp.must_fail($$select pg_temp.reg('นายไม่มี บัตร','1980-03-01', 'p_id_type=>''none'', p_no_id_reason=>''forgot'', p_dob_year_only=>true')$$, '%year_only%');
create temp table n as select * from pg_temp.reg('นายไม่มี บัตรเลย','1980-01-01', $$p_id_type=>'none', p_no_id_reason=>'forgot', p_dob_year_only=>true, p_phone=>'081-222-3333'$$);
select pg_temp.check((select cid is null and hn ~ '^\d{6}$' from n), 'no document: HN only, no made-up number');
select pg_temp.check((pg_temp.reg('นางอื่น คนละคน','1980-01-01', $$p_id_type=>'none', p_no_id_reason=>'stateless'$$)).cid is null, 'several patients without a document');
-- duplicates
select pg_temp.must_fail($$select pg_temp.reg('ไม่มี บัตรเลย','1980-07-09', 'p_id_type=>''none'', p_no_id_reason=>''lost''')$$, 'DUPLICATE:%');
select pg_temp.must_fail($$select pg_temp.reg('น.ส.ไม่มี นามสกุลใหม่','1985-07-09', 'p_id_type=>''none'', p_no_id_reason=>''lost'', p_phone=>''0812223333''')$$, 'DUPLICATE:%');
select pg_temp.check((select count(*) from public.patient_duplicates('สมศรี ใจดี','1952-03-14')) = 1, 'title ignored');
select pg_temp.check((select count(*) from public.patient_duplicates('นางสมสี ใจดี','1952-03-14')) = 1, 'typo still found');
select pg_temp.check((select count(*) from public.patient_duplicates('นางสมศรี ใจดี','1960-01-01')) = 0, 'same name, other birthday and no phone: no warning');
select pg_temp.check((select count(*) from public.patient_duplicates('นายวิชัย แซ่ตั้ง','1952-03-14')) = 0, 'same birthday, other name: no warning');
select pg_temp.check((select count(*) from public.patient_duplicates('นายวิชัย บัตรเลย','1970-01-01', false, '0812223333')) = 0, 'relative sharing a phone: no warning');
select pg_temp.check((pg_temp.reg('ไม่มี บัตรเลย','1980-07-09', $$p_id_type=>'none', p_no_id_reason=>'lost', p_not_duplicate=>true$$)).id is not null, 'staff can confirm a different person');
-- add the document later
select pg_temp.check((select (public.set_patient_id_doc(id, 'thai', '1100100100012', p_dob => '1980-05-04')).hn = hn from n), 'document added, same HN');
select pg_temp.check((select id_type='thai' and no_id_reason is null and not dob_year_only and dob='1980-05-04' from public.patients where id=(select id from n)), 'reason cleared, birthday completed');
select pg_temp.check((select count(*)=1 and min(no_id_reason)='forgot' and min(changed_by)='จนท.เวชระเบียน' from public.patient_id_history where patient_id=(select id from n)), 'old state kept with who changed it');
update public.patients set phone='099' where id=(select id from n);
select pg_temp.check((select count(*)=1 from public.patient_id_history where patient_id=(select id from n)), 'other edits add no history');
select pg_temp.must_fail(format($$select public.set_patient_id_doc(%L,'thai','3500100123457')$$,(select id from n)), '%patients_clinic_id_cid_key%');
select pg_temp.must_fail($$delete from public.patient_id_history$$, '%permission denied%');
-- roles and clinics
select pg_temp.as_user(5);
select pg_temp.must_fail(format($$select public.set_patient_id_doc(%L,'none',p_no_id_reason=>'lost')$$,(select id from n)), '%ไม่มีสิทธิ์%');
select pg_temp.check((select count(*) from public.patient_id_history)=0, 'cashier cannot read old documents');
select pg_temp.as_user(8);
select pg_temp.must_fail(format($$select public.set_patient_id_doc(%L,'none',p_no_id_reason=>'lost')$$,(select id from n)), '%ไม่พบผู้ป่วย%');
select pg_temp.check((select count(*) from public.patient_duplicates('สมศรี ใจดี','1952-03-14'))=0, 'other clinic sees no duplicate');
-- kiosk
select pg_temp.as_user(6);
select pg_temp.check(public.kiosk_checkin('102', 2491)->>'ok'='true', 'kiosk by HN');
select pg_temp.check(public.kiosk_checkin('000105', 1980)->>'ok'='true', 'kiosk accepts a C.E. birth year');
select pg_temp.check(public.kiosk_checkin('000105', 2500)->>'reason'='not_found', 'HN needs the right birth year');
select pg_temp.check(public.kiosk_checkin('0012345678901', 2534)->>'ok'='true', 'confirmed pink card at the kiosk');
select pg_temp.check(public.kiosk_checkin('123456789', 2534)->>'reason'='bad_cid', 'half-typed ID is not an HN');
reset role;
select 'PATIENT ID TESTS PASSED';
rollback;
