-- Porter dispatch: who may request/accept/move jobs, the six-step
-- timeline, equipment, porters cannot read clinical data, LINE alerts for
-- porters (no patient name), LINE commands, KPIs. Run after migrations + seed.sql.
\set ON_ERROR_STOP 1
\set QUIET 1

begin;

insert into auth.users (id, email) values
 ('10000000-0000-4000-8000-000000000001','admin@test'),('10000000-0000-4000-8000-000000000002','recep@test'),
 ('10000000-0000-4000-8000-000000000003','nurse@test'),('10000000-0000-4000-8000-000000000004','doc@test'),
 ('10000000-0000-4000-8000-000000000005','pharm@test'),('10000000-0000-4000-8000-000000000007','porterA@test'),
 ('10000000-0000-4000-8000-000000000008','porterB@test'),('10000000-0000-4000-8000-000000000009','other@test');
insert into public.clinics (id, name) values ('00000000-0000-4000-8000-000000000002', 'คลินิกอื่น');
insert into public.staff (user_id, clinic_id, role, display_name) values
 ('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','admin','ผู้ดูแลระบบ'),
 ('10000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','reception','จนท.เวชระเบียน'),
 ('10000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000001','nurse','พยาบาล ก.'),
 ('10000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000001','doctor','นพ.ทดสอบ'),
 ('10000000-0000-4000-8000-000000000005','00000000-0000-4000-8000-000000000001','pharmacist','ภก.ทดสอบ'),
 ('10000000-0000-4000-8000-000000000007','00000000-0000-4000-8000-000000000001','porter','เปล ก.'),
 ('10000000-0000-4000-8000-000000000008','00000000-0000-4000-8000-000000000001','porter','เปล ข.'),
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
create function pg_temp.loc(n text, lv int default 1) returns bigint language sql as $$
  select id from public.porter_locations where name = n and level = lv and clinic_id = '00000000-0000-4000-8000-000000000001' $$;
create function pg_temp.req(extra jsonb default '{}') returns bigint language sql as $$
  select public.porter_request(jsonb_build_object('from_id', pg_temp.loc('ห้องฉุกเฉิน'), 'to_id', pg_temp.loc('CT', 2),
    'priority', 'normal', 'equipment', 'stretcher') || extra) $$;

-- the test session reads as postgres; switch to the app role for RLS
grant execute on function pg_temp.loc(text, int), pg_temp.req(jsonb) to authenticated;
set role authenticated;

-- ---------------- layout: admin only ----------------
select pg_temp.as_user(1);
insert into public.porter_locations (level, name, kind, x, y) values (1, 'จุดทดสอบ', 'other', 1, 1);
select pg_temp.check(pg_temp.loc('จุดทดสอบ') is not null, 'admin adds a pickup point');
select pg_temp.as_user(3);
select pg_temp.must_fail($$insert into public.porter_locations (level, name) values (1, 'แอบเพิ่ม')$$, '%row-level security%');
select pg_temp.must_fail($$insert into public.porter_equipment (kind, code) values ('wheelchair', 'WC-99')$$, '%row-level security%');
update public.porter_equipment set status = 'maintenance' where code = 'WC-01';
select pg_temp.check((select status from public.porter_equipment where code = 'WC-01') = 'available', 'nurse cannot change equipment status');

-- ---------------- porters: no clinical data ----------------
select pg_temp.as_user(7);
select pg_temp.check((select count(*) from public.patients) = 0, 'porter cannot read patients');
select pg_temp.check((select count(*) from public.patient_allergies) = 0, 'porter cannot read allergies');
select pg_temp.check((select count(*) from public.drugs) = 0, 'porter cannot read drugs/stock');
select pg_temp.check((select count(*) from public.porter_locations) > 10, 'porter reads the layout');
select pg_temp.check((select count(*) from public.staff) > 0, 'porter sees staff names (for dispatch)');
select pg_temp.as_user(3);
select pg_temp.check((select count(*) from public.patients) >= 5, 'nurse still reads patients');

-- ---------------- requests ----------------
select pg_temp.as_user(5);
select pg_temp.must_fail($$select pg_temp.req()$$, '%เฉพาะพยาบาล%');
select pg_temp.as_user(7);
select pg_temp.must_fail($$select pg_temp.req()$$, '%เฉพาะพยาบาล%');
select pg_temp.as_user(3);
select pg_temp.must_fail($$select pg_temp.req(jsonb_build_object('to_id', pg_temp.loc('ห้องฉุกเฉิน')))$$, '%ไม่ใช่ที่เดียวกัน%');
select pg_temp.must_fail($$select pg_temp.req('{"priority":"scheduled"}')$$, '%นัดล่วงหน้า%');
select pg_temp.must_fail($$select pg_temp.req('{"needs":["teleport"]}')$$, '%porter_jobs_needs_check%');

-- no porter has LINE yet: no alert queued
select pg_temp.req(jsonb_build_object('patient_id', '00000000-0000-4000-8000-000000000101', 'from_detail', 'เตียง 2',
                                      'needs', jsonb_build_array('oxygen','iv'), 'priority', 'stat'));
select pg_temp.check((select job_no from public.porter_jobs order by id desc limit 1) = 1, 'first job is JOB-0001');
select pg_temp.check((select patient_label from public.porter_jobs where job_no = 1) like 'HN 000101 · นางสมศรี ใจดี · % ปี หญิง',
  'job carries the wristband label');
select pg_temp.check((select count(*) from public.staff_line_messages) = 0, 'no LINE alert without linked porters');

-- ---------------- staff LINE link (8 digits) ----------------
select pg_temp.as_user(7);
create temp table k as select public.staff_line_new_code() as code;
reset role;
select pg_temp.check((select code from k) ~ '^\d{8}$', 'staff link code has 8 digits');
select pg_temp.check(public.line_link('U' || repeat('a', 32), (select code from k), 'เปลเอ') like 'เชื่อม LINE กับบัญชีพนักงาน เปล ก.%',
  'porter links LINE with the 8-digit code');
select pg_temp.check(public.line_link('U' || repeat('b', 32), (select code from k), 'x') like 'รหัสพนักงานไม่ถูกต้อง%', 'staff code works once');
select pg_temp.check(public.line_link('U' || repeat('b', 32), '123456', 'x') like 'รหัสไม่ถูกต้อง%', '6-digit patient path unchanged');
select pg_temp.check((public.line_porter('U' || repeat('b', 32), '{}') ->> 'text') like 'LINE นี้ยังไม่ได้เชื่อม%', 'unlinked LINE gets no job data');
set role authenticated;

-- porter A on duty, B off: new jobs alert A only
select pg_temp.as_user(7); select public.porter_set_duty(true);
select pg_temp.as_user(3);
create temp table j2 as select pg_temp.req('{"porters_needed":1}') as id;
select pg_temp.check((select count(*) from public.staff_line_messages where job_id = (select id from j2)) = 0,
  'nurse cannot read the staff outbox');
reset role;
select pg_temp.check((select count(*) from public.staff_line_messages where job_id = (select id from j2)) = 1, 'new job alerts the on-duty porter');
select pg_temp.check((select body from public.staff_line_messages where job_id = (select id from j2)) not like '%000101%'
                 and (select body from public.staff_line_messages m join public.porter_jobs j on j.id = m.job_id where j.job_no = 1 limit 1) is null,
  'LINE alert has no HN and the first job (before linking) queued nothing');
select pg_temp.check((select buttons -> 0 ->> 'data' from public.staff_line_messages where job_id = (select id from j2)) = 'a=pa&x=' || (select id from j2),
  'alert carries an accept button');
select pg_temp.check(array_length(recipients, 1) = 1, 'staff outbox resolves the porter LINE id') from public.staff_line_claim(10) limit 1;
select public.staff_line_mark(id, 'sent') from public.staff_line_messages where send_status = 'sending';
set role authenticated;

-- ---------------- accept / steps ----------------
select pg_temp.as_user(3);
select pg_temp.must_fail(format('select public.porter_accept(%s)', (select id from j2)), '%เฉพาะพนักงานเปล%');
select pg_temp.as_user(7);
select pg_temp.check(public.porter_accept((select id from j2)) like 'รับงาน JOB-0002 แล้ว%', 'porter accepts');
select pg_temp.as_user(8);
select pg_temp.must_fail(format('select public.porter_accept(%s)', (select id from j2)), '%ครบแล้ว%');
select pg_temp.must_fail(format($$select public.porter_step(%s, 'at_pickup')$$, (select id from j2)), '%ที่รับงานนี้%');
select pg_temp.as_user(7);
select pg_temp.must_fail(format($$select public.porter_step(%s, 'in_transit')$$, (select id from j2)), '%ไปขั้นนี้ไม่ได้%');
select pg_temp.must_fail(format($$select public.porter_step(%s, 'at_pickup', (select id from public.porter_equipment where code='WC-02'))$$,
  (select id from j2)), '%ที่ตรงกับงาน%');
select pg_temp.check(public.porter_step((select id from j2), 'at_pickup', (select id from public.porter_equipment where code = 'ST-01')) like '%ตรวจป้ายข้อมือ%',
  'at pickup with a stretcher');
select pg_temp.check((select status from public.porter_equipment where code = 'ST-01') = 'in_use', 'stretcher is in use');
select pg_temp.must_fail($$select public.porter_set_duty(false)$$, '%ปิดงานที่ค้าง%');
select public.porter_step((select id from j2), 'in_transit');
select pg_temp.as_user(3);
select pg_temp.must_fail(format($$select public.porter_cancel(%s, 'ไม่ไปแล้ว')$$, (select id from j2)), '%ก่อนเริ่มเคลื่อนย้าย%');
select public.porter_step((select id from j2), 'delivered');   -- a nurse at the destination may confirm
select pg_temp.as_user(7);
select public.porter_step((select id from j2), 'completed');
select pg_temp.check((select status from public.porter_equipment where code = 'ST-01') = 'available', 'equipment returned on completion');
select pg_temp.check((select pickup_at is not null and transit_at is not null and delivered_at is not null and completed_at is not null
                        and status = 'completed' from public.porter_jobs where id = (select id from j2)), 'all timeline timestamps set');
select pg_temp.must_fail($$update public.porter_jobs set status = 'requested'$$, '%permission denied%');

-- ---------------- release / assign / cancel ----------------
select pg_temp.as_user(3);
create temp table j3 as select pg_temp.req('{"equipment":"wheelchair","porters_needed":2}') as id;
select pg_temp.as_user(7);
select public.porter_accept((select id from j3));
select public.porter_release((select id from j3));
select pg_temp.check((select status from public.porter_jobs where id = (select id from j3)) = 'requested', 'released job goes back to waiting');
select pg_temp.as_user(4);
select pg_temp.must_fail(format($$select public.porter_assign(%s, array['10000000-0000-4000-8000-000000000007']::uuid[])$$, (select id from j3)),
  '%เฉพาะพยาบาลหรือเวชระเบียน%');
select pg_temp.as_user(2);
select pg_temp.must_fail(format($$select public.porter_assign(%s, array['10000000-0000-4000-8000-000000000003']::uuid[])$$, (select id from j3)),
  '%เฉพาะพนักงานเปล%');
select public.porter_assign((select id from j3), array['10000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000008']::uuid[]);
select pg_temp.check((select count(*) from public.porter_job_staff where job_id = (select id from j3)) = 2, 'dispatcher assigns two porters');
select pg_temp.must_fail(format($$select public.porter_cancel(%s, '')$$, (select id from j3)), '%เหตุผล%');
select public.porter_cancel((select id from j3), 'ผู้ป่วยกลับบ้านแล้ว');
reset role;
select pg_temp.check((select count(*) from public.staff_line_messages where job_id = (select id from j3) and body like 'ยกเลิกงาน%') = 1,
  'cancel alerts the linked porter on the job');
set role authenticated;

-- ---------------- LINE commands ----------------
select pg_temp.as_user(3);
create temp table j4 as select pg_temp.req('{"priority":"urgent"}') as id;
reset role;
select pg_temp.check((public.line_porter('U' || repeat('a', 32), '{"a":"pl"}') -> 'options')
                     @> jsonb_build_array(jsonb_build_object('data', 'a=pa&x=' || (select id from j4)))
                 and (public.line_porter('U' || repeat('a', 32), '{"a":"pl"}') ->> 'text') like '%งานรอรับ%JOB-0001 [ฉุกเฉิน]%JOB-0004%',
  'LINE list offers waiting jobs, emergencies first');
select pg_temp.check((public.line_porter('U' || repeat('a', 32), jsonb_build_object('a', 'pa', 'x', (select id from j4)::text)) ->> 'text')
  like 'รับงาน JOB-0004 แล้ว%', 'porter accepts from LINE');
select pg_temp.check((public.line_porter('U' || repeat('a', 32), jsonb_build_object('a', 'ps', 'x', (select id from j4)::text, 't', 'delivered'))
  ->> 'text') like '%ไปขั้นนี้ไม่ได้%', 'LINE step out of order is refused politely');
select pg_temp.check((public.line_porter('U' || repeat('a', 32), jsonb_build_object('a', 'ps', 'x', (select id from j4)::text, 't', 'at_pickup'))
  -> 'options' -> 0 ->> 'label') = 'เริ่มเคลื่อนย้าย', 'LINE offers the next step');
select pg_temp.check(public.line_unlink_user('U' || repeat('a', 32)) = 1, 'unfollow removes the staff link');
set role authenticated;

-- ---------------- KPIs and tenancy ----------------
select pg_temp.as_user(3);
select pg_temp.check((public.porter_kpi() ->> 'jobs')::int = 3 and (public.porter_kpi() ->> 'done')::int = 1
                     and (public.porter_kpi() ->> 'on_time')::numeric = 100
                     and (public.porter_kpi() -> 'equipment' -> 'stretcher' ->> 'total')::int = 3,
  'KPIs: jobs today (cancelled excluded), done, on-time, equipment');
select pg_temp.as_user(9);
select pg_temp.check((select count(*) from public.porter_jobs) = 0 and (select count(*) from public.porter_locations) = 0,
  'other clinic sees no jobs or layout');
select pg_temp.must_fail(format($$select public.porter_cancel(%s, 'ข้ามคลินิก')$$, (select id from j4)), '%ไม่พบงาน%');

reset role;
rollback;
\echo PORTER TESTS PASSED
