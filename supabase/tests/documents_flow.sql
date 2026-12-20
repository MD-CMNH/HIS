-- Patient documents: who may upload, read, remove; files stay in the
-- clinic's own folder; removal keeps the row; views are audited.
-- Run after migrations + seed.sql.
\set ON_ERROR_STOP 1
\set QUIET 1

begin;

insert into auth.users (id, email) values
 ('10000000-0000-4000-8000-000000000001','admin@test'),('10000000-0000-4000-8000-000000000002','recep@test'),
 ('10000000-0000-4000-8000-000000000003','nurse@test'),('10000000-0000-4000-8000-000000000004','doc@test'),
 ('10000000-0000-4000-8000-000000000005','pharm@test'),('10000000-0000-4000-8000-000000000006','tv@test'),
 ('10000000-0000-4000-8000-000000000007','porter@test'),('10000000-0000-4000-8000-000000000009','doc2@test');
insert into public.clinics (id, name) values ('00000000-0000-4000-8000-000000000002', 'คลินิกอื่น');
insert into public.staff (user_id, clinic_id, role, display_name) values
 ('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','admin','ผู้ดูแลระบบ'),
 ('10000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','reception','จนท.เวชระเบียน'),
 ('10000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000001','nurse','พยาบาล ก.'),
 ('10000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000001','doctor','หมอ ก.'),
 ('10000000-0000-4000-8000-000000000005','00000000-0000-4000-8000-000000000001','pharmacist','เภสัช ก.'),
 ('10000000-0000-4000-8000-000000000006','00000000-0000-4000-8000-000000000001','display','จอหน้าห้องรอ'),
 ('10000000-0000-4000-8000-000000000007','00000000-0000-4000-8000-000000000001','porter','เปล ก.'),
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

-- a visit today for patient 101; another patient's visit for the mismatch test
set role authenticated;
select pg_temp.as_user(2);
create temp table v1 as select * from public.open_visit('00000000-0000-4000-8000-000000000101', 'A');
create temp table v2 as select * from public.open_visit('00000000-0000-4000-8000-000000000102', 'A');
reset role;
grant select on v1, v2 to authenticated;
set role authenticated;

-- 1. reception uploads a scan (file + row) for patient 101
select pg_temp.as_user(2);
insert into storage.objects (bucket_id, name)
values ('patient-docs', '00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000101/a.jpg');
insert into public.patient_documents (clinic_id, patient_id, visit_id, kind, title, path, mime, size_bytes)
values ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101', (select id from v1),
        'handwritten', 'บันทึกแพทย์', '00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000101/a.jpg',
        'image/jpeg', 120000);
select pg_temp.check((select count(*) from public.patient_documents) = 1, 'reception uploads a document');

-- 2. rules on insert
select pg_temp.must_fail($$insert into public.patient_documents (clinic_id, patient_id, visit_id, kind, path, mime, size_bytes)
  values ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101', (select id from v2),
          'lab', '00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000101/b.pdf', 'application/pdf', 10)$$,
  '%ไม่ตรงกับผู้ป่วย%');
select pg_temp.must_fail($$insert into public.patient_documents (clinic_id, patient_id, kind, path, mime, size_bytes)
  values ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101',
          'lab', '00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000102/c.pdf', 'application/pdf', 10)$$,
  '%row-level security%');
select pg_temp.must_fail($$insert into public.patient_documents (clinic_id, patient_id, kind, path, mime, size_bytes)
  values ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101',
          'lab', '00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000101/d.exe', 'application/x-msdownload', 10)$$,
  '%check constraint%');
select pg_temp.must_fail($$insert into storage.objects (bucket_id, name)
  values ('patient-docs', '00000000-0000-4000-8000-000000000002/x/e.jpg')$$, '%row-level security%');

-- 3. who can read
select pg_temp.as_user(4);
select pg_temp.check((select count(*) from public.patient_documents) = 1, 'doctor reads documents');
select pg_temp.check((select count(*) from storage.objects where bucket_id = 'patient-docs') = 1, 'doctor reads the file');
select pg_temp.as_user(5);
select pg_temp.check((select count(*) from public.patient_documents) = 1, 'pharmacist reads documents');
select pg_temp.must_fail($$insert into storage.objects (bucket_id, name)
  values ('patient-docs', '00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000101/f.jpg')$$,
  '%row-level security%');
select pg_temp.as_user(7);
select pg_temp.check((select count(*) from public.patient_documents) = 0, 'porter cannot read documents');
select pg_temp.check((select count(*) from storage.objects) = 0, 'porter cannot read files');
select pg_temp.as_user(6);
select pg_temp.check((select count(*) from public.patient_documents) = 0, 'screen device cannot read documents');
select pg_temp.as_user(9);
select pg_temp.check((select count(*) from public.patient_documents) = 0, 'other clinic doctor cannot read documents');
select pg_temp.check((select count(*) from storage.objects) = 0, 'other clinic doctor cannot read files');
select pg_temp.must_fail($$select public.log_document_view((select id from public.patient_documents limit 1))$$, '%ไม่พบเอกสาร%');

-- 4. no direct update/delete; removal through the function, with a reason
select pg_temp.as_user(2);
select pg_temp.must_fail($$update public.patient_documents set kind = 'lab'$$, '%permission denied%');
select pg_temp.must_fail($$delete from public.patient_documents$$, '%permission denied%');
create temp table d1 as select id from public.patient_documents;
reset role; grant select on d1 to authenticated; set role authenticated;
select pg_temp.as_user(3);
select pg_temp.must_fail($$select public.remove_document((select id from d1), 'ผิดคน')$$, '%เฉพาะผู้อัปโหลด%');
select pg_temp.as_user(2);
select pg_temp.must_fail($$select public.remove_document((select id from d1), '  ')$$, '%เหตุผล%');
select public.remove_document((select id from d1), 'อัปโหลดผิดคน');
select pg_temp.check((select removed_at is not null and removed_reason = 'อัปโหลดผิดคน' from public.patient_documents),
  'uploader marks removed, row kept');

-- 5. viewing is audited
select pg_temp.as_user(4);
select public.log_document_view((select id from d1));
select pg_temp.check((select count(*) from public.audit_log) = 0, 'doctor cannot read the audit log');
reset role;
select pg_temp.check(exists (select 1 from public.audit_log where action = 'view' and table_name = 'patient_documents'
  and patient_id = '00000000-0000-4000-8000-000000000101' and actor = 'หมอ ก.'), 'doctor view is in the audit log');
select pg_temp.check(exists (select 1 from public.audit_log where action = 'insert' and table_name = 'patient_documents'),
  'upload is in the audit log');

rollback;
\echo DOCUMENT TESTS PASSED
