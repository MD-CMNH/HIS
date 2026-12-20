-- Finance: price list, charges, payers and coverage, discount limits,
-- split payment, outstanding balance, gapless receipts, void and refund,
-- claims, shifts and the report. Run after migrations + seed.sql.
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
-- walk a visit from triage to payment (no drugs)
create function pg_temp.to_payment(v uuid, charges text[]) returns void language plpgsql as $$
begin
  perform pg_temp.as_user(3);
  update public.visits set esi=4, sys=120, dia=80, pulse=80, temp=37, spo2=98, chief_complaint='แผล', status='doctor' where id = v;
  perform pg_temp.as_user(4);
  insert into public.visit_diagnoses (visit_id, icd_code) values (v, 'L30.9');
  insert into public.visit_charges (visit_id, service_id) select v, id from public.services where code = any (charges);
  update public.visits set status='payment' where id = v;
end $$;

select pg_temp.check((select count(*) from public.payers where clinic_id='00000000-0000-4000-8000-000000000002' and kind='self') = 1,
  'a new clinic gets its self-pay payer automatically');

-- ---------------- admin: price list and payers ----------------
set role authenticated; select pg_temp.as_user(1);
insert into public.services (code, name, category, price) values
 ('DRESS', 'ทำแผล', 'procedure', 200), ('TDTX', 'ตรวจน้ำตาลปลายนิ้ว', 'lab', 50), ('TCERT', 'ใบรับรองแพทย์', 'cert', 100),
 ('OLD', 'รายการเลิกใช้', 'other', 10);
update public.services set active = false where code = 'OLD';
insert into public.payers (name, kind, visit_cap) values ('บริษัท ก (คู่สัญญา)', 'company', 250);
insert into public.payer_coverage (payer_id, category, pct)
 select id, c, p from public.payers, (values ('consult', 100), ('procedure', 50)) x(c, p) where kind = 'company';
insert into public.payers (name, kind, copay_fixed) values ('บัตรทอง (คู่สัญญา)', 'ucs', 30);
insert into public.payer_coverage (payer_id, category, pct)
 select id, c, 100 from public.payers, unnest(array['consult','drug','procedure','lab']) c where kind = 'ucs';
select pg_temp.must_fail($$insert into public.payer_coverage (payer_id, category, pct) select id, 'consult', 100 from public.payers where kind='self'$$, '%ชำระเอง%');
select pg_temp.must_fail($$update public.payers set active=false where kind='self'$$, '%ชำระเอง%');
select pg_temp.must_fail($$insert into public.payers (name, kind) values ('ซ้ำ', 'self')$$, '%payers_one_self%');

select pg_temp.as_user(2);
select pg_temp.must_fail($$insert into public.services (code, name, category, price) values ('X', 'x', 'other', 1)$$, '%row-level security%');
select pg_temp.must_fail($$insert into public.payers (name, kind) values ('x', 'company')$$, '%row-level security%');
update public.services set price = 1 where code = 'DRESS';
select pg_temp.check((select price from public.services where code='DRESS') = 200, 'reception cannot change prices (no rows updated)');

-- ---------------- visit A: self-pay, charges, discount, split, debt ----------------
create temp table t_a as select * from public.open_visit('00000000-0000-4000-8000-000000000105', 'A');
create temp table t_c as select * from public.open_visit('00000000-0000-4000-8000-000000000103', 'A');
create temp table t_u as select * from public.open_visit('00000000-0000-4000-8000-000000000102', 'A');
select pg_temp.as_user(5);
select pg_temp.must_fail(format($$insert into public.visit_charges (visit_id, service_id) select %L, id from public.services where code='TDTX'$$, (select id from t_a)), '%เพิ่มหรือลบค่าบริการได้เฉพาะ%');
select pg_temp.to_payment((select id from t_a), array['DRESS','TDTX']);
select pg_temp.must_fail(format($$insert into public.visit_charges (visit_id, service_id) select %L, id from public.services where code='OLD'$$, (select id from t_a)), '%ปิดใช้งาน%');
insert into public.visit_charges (visit_id, service_id, unit_price) select (select id from t_a), id, 1 from public.services where code = 'TCERT';
select pg_temp.check((select unit_price from public.visit_charges where visit_id=(select id from t_a) and service_id=(select id from public.services where code='TCERT')) = 100,
  'charge price comes from the price list, not the client');
select pg_temp.as_user(1);
update public.services set price = 300 where code = 'DRESS';

select pg_temp.as_user(4);
select pg_temp.must_fail(format($$select public.bill_preview(%L)$$, (select id from t_a)), '%เฉพาะการเงิน%');

select pg_temp.as_user(6);
create temp table t_pa as select public.bill_preview((select id from t_a)) j;
select pg_temp.check((select (j->>'total')::numeric from t_pa) = 150 + 200 + 50 + 100, 'preview: fee + dressing (old price kept) + DTX + certificate = 500');
select pg_temp.check((select (j->>'covered')::numeric from t_pa) = 0 and (select (j->>'discount_max')::numeric from t_pa) = 100, 'self-pay: nothing covered, cashier may discount up to 20%');
select pg_temp.check((select jsonb_array_length(j->'lines') from t_pa) = 4, 'preview has 4 lines');
select pg_temp.must_fail(format($$select public.pay_visit(%L, '[{"method":"cash","amount":500}]')$$, (select id from t_a)), '%เปิดกะ%');
select public.open_shift(1000);
select pg_temp.must_fail($$select public.open_shift(0)$$, '%เปิดกะไว้แล้ว%');
select pg_temp.must_fail(format($$select public.pay_visit(%L, '[]', null, 200, 'ญาติพนักงาน')$$, (select id from t_a)), '%เพดาน%');
select pg_temp.must_fail(format($$select public.pay_visit(%L, '[{"method":"cash","amount":450}]', null, 50)$$, (select id from t_a)), '%เหตุผลของส่วนลด%');
select pg_temp.must_fail(format($$select public.pay_visit(%L, '[{"method":"cash","amount":501}]')$$, (select id from t_a)), '%เกินยอด%');
select pg_temp.must_fail(format($$select public.pay_visit(%L, '[{"method":"cash","amount":400}]')$$, (select id from t_a)), '%ค้างชำระ%');
select pg_temp.must_fail(format($$select public.pay_visit(%L, '[{"method":"cash","amount":500,"tendered":400}]')$$, (select id from t_a)), '%น้อยกว่า%');
select pg_temp.must_fail(format($$select public.pay_visit(%L, '[{"method":"cheque","amount":500}]')$$, (select id from t_a)), '%วิธีชำระ%');
create temp table t_ba as select * from public.pay_visit((select id from t_a),
  '[{"method":"cash","amount":300,"tendered":500},{"method":"transfer","amount":100,"ref":"QR123"}]',
  null, 50, 'ญาติพนักงาน', 'จ่ายส่วนที่เหลือครั้งหน้า');
select pg_temp.check((select total from t_ba) = 500 and (select discount from t_ba) = 50 and (select copay from t_ba) = 450, 'bill: 500 - discount 50 = 450');
select pg_temp.check((select paid from t_ba) = 400 and (select debt_note from t_ba) is not null, '400 paid, 50 outstanding with a note');
select pg_temp.check((select receipt_no from t_ba) like 'R__-000001', 'first receipt of the year: R<yy>-000001');
select pg_temp.check((select method from t_ba) = 'เงินสด+โอน/QR', 'method label lists both methods');
select pg_temp.check((select string_agg(category, ',' order by id) from public.bill_items where bill_id=(select id from t_ba)) = 'consult,procedure,lab,cert', 'items carry categories in order');
select pg_temp.check((select tendered from public.payments where bill_id=(select id from t_ba) and method='cash') = 500, 'cash tendered kept for change');
select pg_temp.check((select status from public.visits where id=(select id from t_a)) = 'done', 'visit A done');
select pg_temp.must_fail(format($$delete from public.visit_charges where visit_id=%L$$, (select id from t_a)), '%ปิดแล้ว%');
select pg_temp.must_fail(format($$update public.bills set paid = copay where id=%L$$, (select id from t_ba)), '%permission denied%');
select pg_temp.must_fail(format($$insert into public.payments (clinic_id, bill_id, method, amount) values ('00000000-0000-4000-8000-000000000001', %L, 'cash', 1)$$, (select id from t_ba)), '%permission denied%');
select pg_temp.must_fail(format($$select public.collect_payment(%L, '[{"method":"cash","amount":60}]')$$, (select id from t_ba)), '%เกินยอดค้าง%');
select pg_temp.check((select paid from public.collect_payment((select id from t_ba), '[{"method":"cash","amount":50}]')) = 450, 'outstanding 50 collected later');

-- ---------------- visit C: company payer with cap, claim ----------------
select pg_temp.to_payment((select id from t_c), array['DRESS']);
select pg_temp.as_user(6);
select pg_temp.check((select (j->>'payer_id')::bigint from (select public.bill_preview((select id from t_c)) j) x)
  = (select id from public.payers where kind='self'), 'SSO patient with no SSO contract defaults to self-pay');
create temp table t_bc as select * from public.pay_visit((select id from t_c), '[{"method":"cash","amount":200}]',
  (select id from public.payers where kind='company'), 0, null, null, 'EMP-7781');
select pg_temp.check((select total from t_bc) = 450 and (select covered from t_bc) = 250 and (select copay from t_bc) = 200,
  'company: 150 consult + 50% of 300 dressing = 300, capped at 250');
select pg_temp.check((select string_agg(covered::text, ',' order by id) from public.bill_items where bill_id=(select id from t_bc)) = '150.00,100.00',
  'cap taken off the last line so lines add up to 250');
select pg_temp.check((select claim_state from t_bc) = 'pending' and (select receipt_no from t_bc) like 'R__-000002', 'claim pending, receipt 2');
select pg_temp.must_fail(format($$select public.set_claim_state(array[%L]::uuid[], 'paid')$$, (select id from t_bc)), '%เปลี่ยนเป็นสถานะนี้ไม่ได้%');
select pg_temp.check(public.set_claim_state(array[(select id from t_bc)], 'submitted', 'INV-001') = 1, 'claim submitted');
select pg_temp.must_fail(format($$select public.void_bill(%L, 'ผิดสิทธิ')$$, (select id from t_bc)), '%เรียกเก็บ%');

-- ---------------- visit U: UC payer with fixed copay, void and re-bill ----------------
select pg_temp.as_user(4);
select pg_temp.to_payment((select id from t_u), array[]::text[]);
select pg_temp.as_user(6);
create temp table t_bu as select * from public.pay_visit((select id from t_u), '[{"method":"cash","amount":30}]');
select pg_temp.check((select covered from t_bu) = 120 and (select copay from t_bu) = 30
  and (select payer_id from t_bu) = (select id from public.payers where kind='ucs'), 'UC patient: default UC payer, patient pays the fixed 30');
create temp table t_msgs as select count(*) n from public.line_messages where patient_id='00000000-0000-4000-8000-000000000102';
select pg_temp.must_fail(format($$select public.void_bill(%L, '')$$, (select id from t_bu)), '%เหตุผล%');
select public.void_bill((select id from t_bu), 'เลือกสิทธิผิด');
select pg_temp.check((select voided_at is not null and paid = 0 from public.bills where id=(select id from t_bu)), 'bill voided, number kept');
select pg_temp.check((select amount from public.payments where bill_id=(select id from t_bu) and kind='refund') = -30, 'cash refund recorded');
select pg_temp.check((select status from public.visits where id=(select id from t_u)) = 'payment', 'visit back to payment');
select pg_temp.check((select count(*) from public.line_messages where patient_id='00000000-0000-4000-8000-000000000102') = (select n from t_msgs),
  'no LINE message when a void reopens the visit');
select pg_temp.must_fail(format($$select public.void_bill(%L, 'ซ้ำ')$$, (select id from t_bu)), '%ไปแล้ว%');

select pg_temp.as_user(1);
select public.open_shift(0);
create temp table t_bu2 as select * from public.pay_visit((select id from t_u), '[{"method":"cash","amount":150}]', (select id from public.payers where kind='self'));
select pg_temp.check((select receipt_no from t_bu2) like 'R__-000004', 'gapless numbering: re-bill gets receipt 4');
select pg_temp.as_user(6);
select pg_temp.must_fail(format($$select public.void_bill(%L, 'ลองยกเลิก')$$, (select id from t_bu2)), '%ตัวเองออก%');

-- ---------------- shift close and report ----------------
select pg_temp.check((public.shift_summary() ->> 'cash_expected')::numeric = 1000 + 300 + 50 + 200 + 30 - 30, 'expected cash = float + cash in - refunds');
select pg_temp.must_fail($$select public.close_shift(1500)$$, '%ขาด 50%');
select pg_temp.check((public.close_shift(1500, 'ทอนเกิน') -> 'shift' ->> 'expected_cash')::numeric = 1550, 'shift closed with the shortfall noted');
select pg_temp.must_fail($$select public.collect_payment((select id from public.bills limit 1), '[{"method":"cash","amount":1}]')$$, '%');

create temp table t_r as select public.finance_report(private.today(), private.today()) j;
select pg_temp.check((select (j->>'bills')::int from t_r) = 3 and (select (j->'voided'->>'n')::int from t_r) = 1, 'report: 3 live bills, 1 void');
select pg_temp.check((select (j->>'collected')::numeric from t_r) = 300 + 100 + 50 + 200 + 30 - 30 + 150, 'report: money collected net of refunds');
select pg_temp.check((select (x->>'net')::numeric from t_r, jsonb_array_elements(j->'by_method') x where x->>'method' = 'transfer') = 100, 'report: transfers 100');
select pg_temp.check((select (j->>'covered')::numeric from t_r) = 250 and (select (j->>'discount')::numeric from t_r) = 50, 'report: covered and discount');
select pg_temp.check((select (j->'outstanding'->>'n')::int from t_r) = 0, 'report: nothing outstanding');

select pg_temp.as_user(3);
select pg_temp.must_fail($$select public.finance_report(current_date, current_date)$$, '%เฉพาะการเงิน%');
select pg_temp.check((select count(*) from public.payments) = 0, 'nurse cannot read payments');
select pg_temp.as_user(9);
select pg_temp.check((select count(*) from public.payers) = 1, 'other clinic sees only its own payer');
select pg_temp.must_fail(format($$select public.bill_preview(%L)$$, (select id from t_a)), '%ไม่พบ visit%');
select pg_temp.must_fail(format($$select public.void_bill(%L, 'ข้ามคลินิก')$$, (select id from t_ba)), '%ไม่พบใบเสร็จ%');
set role anon;
select pg_temp.must_fail($$select * from public.payments$$, '%permission denied%');
reset role;

\echo FINANCE TESTS PASSED
rollback;
