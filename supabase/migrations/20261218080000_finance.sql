-- =====================================================================
-- Finance: price list, payers and coverage, split payment, outstanding
-- balances, receipt void, cashier shifts, payer claims, reports.
--
-- Money rows (bills, bill_items, payments, cash_shifts) are written only
-- through the private.* functions below. They check the caller's role
-- and clinic themselves; staff tables keep read access through RLS.
-- Receipt numbers are gapless per clinic per Buddhist year.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Clinic receipt header and finance settings
-- ---------------------------------------------------------------------
alter table public.clinics
  add column legal_name       text check (length(legal_name) <= 200),
  add column address          text check (length(address) <= 300),
  add column phone            text check (length(phone) <= 40),
  add column tax_id           text check (tax_id ~ '^\d{13}$'),
  add column license_no       text check (length(license_no) <= 60),
  add column receipt_note     text check (length(receipt_note) <= 300),
  add column discount_max_pct numeric(5,2) not null default 20 check (discount_max_pct between 0 and 100);

-- ---------------------------------------------------------------------
-- Price list (services other than the consult fee and drugs)
-- ---------------------------------------------------------------------
create table public.services (
  id        bigint generated always as identity primary key,
  clinic_id uuid not null default private.my_clinic() references public.clinics(id),
  code      text not null check (code ~ '^[A-Z0-9_-]{1,20}$'),
  name      text not null check (length(trim(name)) between 1 and 120),
  category  text not null check (category in ('procedure','lab','xray','supply','cert','other')),
  price     numeric(10,2) not null check (price >= 0 and price <= 1000000),
  active    boolean not null default true,
  unique (clinic_id, code)
);

-- Services charged to a visit. unit_price is copied from the price list
-- by the trigger, so a later price change does not alter this visit.
create table public.visit_charges (
  id         bigint generated always as identity primary key,
  clinic_id  uuid not null references public.clinics(id),
  visit_id   uuid not null references public.visits(id),
  service_id bigint not null references public.services(id),
  qty        numeric(10,2) not null default 1 check (qty > 0 and qty <= 1000),
  unit_price numeric(10,2) not null,
  added_by   uuid default auth.uid(),
  added_at   timestamptz not null default now()
);
create index visit_charges_visit_idx on public.visit_charges(visit_id);
create index visit_charges_service_idx on public.visit_charges(service_id);
create index visit_charges_clinic_idx on public.visit_charges(clinic_id);

-- ---------------------------------------------------------------------
-- Payers and what they cover. Every clinic has exactly one 'self'
-- payer (patient pays). Others are added by the admin per contract:
-- SSO / UC only if the clinic is a contracted unit, companies, insurers.
-- ---------------------------------------------------------------------
create table public.payers (
  id          bigint generated always as identity primary key,
  clinic_id   uuid not null default private.my_clinic() references public.clinics(id),
  name        text not null check (length(trim(name)) between 1 and 80),
  kind        text not null check (kind in ('self','sso','ucs','ofc','company','insurer')),
  copay_fixed numeric(10,2) not null default 0 check (copay_fixed >= 0),  -- patient pays at least this per visit
  visit_cap   numeric(12,2) check (visit_cap >= 0),                        -- payer pays at most this per visit
  active      boolean not null default true,
  unique (clinic_id, name)
);
create unique index payers_one_self on public.payers(clinic_id) where kind = 'self';

create table public.payer_coverage (
  payer_id  bigint not null references public.payers(id) on delete cascade,
  clinic_id uuid not null default private.my_clinic() references public.clinics(id),
  category  text not null check (category in ('consult','drug','procedure','lab','xray','supply','cert','other')),
  pct       numeric(5,2) not null check (pct between 0 and 100),
  primary key (payer_id, category)
);
create index payer_coverage_clinic_idx on public.payer_coverage(clinic_id);

insert into public.payers (clinic_id, name, kind) select id, 'ชำระเอง', 'self' from public.clinics;

create function private.clinic_self_payer() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.payers (clinic_id, name, kind) values (new.id, 'ชำระเอง', 'self');
  return null;
end $$;
create trigger clinics_self_payer after insert on public.clinics
  for each row execute function private.clinic_self_payer();

create function private.payers_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and ((old.kind = 'self') <> (new.kind = 'self') or new.clinic_id <> old.clinic_id) then
    raise exception 'เปลี่ยนประเภท "ชำระเอง" หรือคลินิกของผู้จ่ายไม่ได้';
  end if;
  if new.kind = 'self' and not new.active then raise exception 'ปิดการใช้งาน "ชำระเอง" ไม่ได้'; end if;
  return new;
end $$;
create trigger payers_guard before insert or update on public.payers
  for each row execute function private.payers_guard();

create function private.coverage_guard() returns trigger
language plpgsql set search_path = '' as $$
declare py public.payers;
begin
  select * into py from public.payers where id = new.payer_id;
  if py.kind = 'self' then raise exception 'ผู้ป่วยชำระเองไม่มีส่วนที่ผู้จ่ายครอบคลุม'; end if;
  new.clinic_id := py.clinic_id;
  return new;
end $$;
create trigger payer_coverage_guard before insert or update on public.payer_coverage
  for each row execute function private.coverage_guard();

-- ---------------------------------------------------------------------
-- Cashier shifts (one open drawer per cashier) and payments
-- ---------------------------------------------------------------------
create table public.cash_shifts (
  id            bigint generated always as identity primary key,
  clinic_id     uuid not null references public.clinics(id),
  opened_by     uuid not null,
  opened_at     timestamptz not null default now(),
  opening_float numeric(12,2) not null check (opening_float >= 0),
  closed_at     timestamptz,
  closed_by     uuid,
  counted_cash  numeric(12,2) check (counted_cash >= 0),
  expected_cash numeric(12,2),
  close_note    text,
  check ((closed_at is null) = (counted_cash is null))
);
create unique index cash_shifts_one_open on public.cash_shifts(opened_by) where closed_at is null;
create index cash_shifts_clinic_idx on public.cash_shifts(clinic_id, opened_at desc);

-- bills: money owed by the patient is copay (= total - covered - discount);
-- paid is the net of its payments; the rest is outstanding.
alter table public.bills drop constraint bills_visit_id_key;
alter table public.bills drop constraint bills_receipt_no_key;
alter table public.bills
  add column payer_id        bigint references public.payers(id),
  add column payer_ref       text check (length(payer_ref) <= 60),
  add column discount        numeric(12,2) not null default 0 check (discount >= 0),
  add column discount_reason text,
  add column paid            numeric(12,2) not null default 0,
  add column debt_note       text,
  add column shift_id        bigint references public.cash_shifts(id),
  add column voided_at       timestamptz,
  add column voided_by       uuid,
  add column void_reason     text,
  add column claim_state     text check (claim_state in ('pending','submitted','paid','rejected')),
  add column claim_ref       text check (length(claim_ref) <= 60),
  add column claim_at        timestamptz,
  add constraint bills_receipt_unique unique (clinic_id, receipt_no),
  add constraint bills_amounts check (copay >= 0 and covered >= 0 and total >= 0 and paid >= 0 and paid <= copay);
create unique index bills_one_live_per_visit on public.bills(visit_id) where voided_at is null;
create index bills_clinic_at_idx on public.bills(clinic_id, at desc);
create index bills_payer_idx on public.bills(payer_id);
create index bills_shift_idx on public.bills(shift_id);
create index bills_outstanding_idx on public.bills(clinic_id) where voided_at is null and paid < copay;

alter table public.bill_items
  add column category text not null default 'other'
    check (category in ('consult','drug','procedure','lab','xray','supply','cert','other')),
  add column covered numeric(12,2) not null default 0;

create table public.payments (
  id        bigint generated always as identity primary key,
  clinic_id uuid not null references public.clinics(id),
  bill_id   uuid not null references public.bills(id),
  shift_id  bigint references public.cash_shifts(id),       -- null only for bills made before this migration
  method    text not null check (method in ('cash','transfer','card')),
  kind      text not null default 'pay' check (kind in ('pay','refund')),
  amount    numeric(12,2) not null check ((kind = 'pay' and amount > 0) or (kind = 'refund' and amount < 0)),
  tendered  numeric(12,2),
  ref       text check (length(ref) <= 60),
  by        uuid default auth.uid(),
  at        timestamptz not null default now()
);
create index payments_bill_idx on public.payments(bill_id);
create index payments_shift_idx on public.payments(shift_id);
create index payments_clinic_at_idx on public.payments(clinic_id, at);

create table public.receipt_counters (
  clinic_id uuid not null references public.clinics(id),
  year_be   int  not null,
  n         int  not null,
  primary key (clinic_id, year_be)
);

-- Backfill bills made under the old placeholder rule: fully paid, no payer.
update public.bill_items set category = case when description = 'ค่าบริการทางการแพทย์' then 'consult' else 'drug' end;
update public.bills set paid = copay;
insert into public.payments (clinic_id, bill_id, method, amount, by, at)
select clinic_id, id, case when method ilike '%โอน%' then 'transfer' when method ilike '%บัตร%' then 'card' else 'cash' end,
       copay, by, at
  from public.bills where copay > 0;

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
create function private.need_role(p_msg text, variadic r public.staff_role[]) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := private.my_clinic();
begin
  if c is null or not private.has_role(variadic r) then raise exception '%', p_msg; end if;
  return c;
end $$;

create function private.my_shift() returns bigint
language sql stable security definer set search_path = '' as $$
  select id from public.cash_shifts
   where opened_by = (select auth.uid()) and closed_at is null and clinic_id = private.my_clinic()
$$;

create function private.method_th(m text) returns text
language sql immutable set search_path = '' as $$
  select case m when 'cash' then 'เงินสด' when 'transfer' then 'โอน/QR' when 'card' then 'บัตร' else m end
$$;

create function private.next_receipt(p_clinic uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare y int := extract(year from private.today())::int + 543; k int;
begin
  insert into public.receipt_counters as r (clinic_id, year_be, n) values (p_clinic, y, 1)
  on conflict (clinic_id, year_be) do update set n = r.n + 1
  returning n into k;
  return 'R' || lpad((y % 100)::text, 2, '0') || '-' || lpad(k::text, 6, '0');
end $$;

-- Lines of a visit's bill: consult fee, drugs prescribed, services charged
create function private.bill_lines(p_visit uuid)
returns table (ord int, category text, description text, qty numeric, unit_price numeric, amount numeric, ref bigint)
language sql stable security definer set search_path = '' as $$
  select * from (
    select 0 as ord, 'consult'::text, 'ค่าบริการทางการแพทย์'::text, 1::numeric, c.consult_fee, c.consult_fee, null::bigint
      from public.visits v join public.clinics c on c.id = v.clinic_id
     where v.id = p_visit and c.consult_fee > 0
    union all
    select 1, 'drug', d.name, r.qty::numeric, d.price, r.qty * d.price, r.id
      from public.prescriptions r join public.drugs d on d.id = r.drug_id where r.visit_id = p_visit
    union all
    select 2, s.category, s.name, x.qty, x.unit_price, round(x.qty * x.unit_price, 2), x.id
      from public.visit_charges x join public.services s on s.id = x.service_id where x.visit_id = p_visit
  ) l order by 1, 7
$$;

-- Lines with the payer's share. Coverage per category, then the visit cap
-- and the fixed copay limit the total; the limit is taken off the last
-- lines first so line shares always add up to the bill's covered amount.
create function private.bill_calc(p_visit uuid, p_payer bigint)
returns table (ord int, category text, description text, qty numeric, unit_price numeric, amount numeric, covered numeric, ref bigint)
language plpgsql stable security definer set search_path = '' as $$
declare py public.payers; tot numeric; nominal numeric; lim numeric; r record; c numeric;
begin
  select * into py from public.payers where id = p_payer;
  select coalesce(sum(l.amount), 0), coalesce(sum(round(l.amount * coalesce(pc.pct, 0) / 100, 2)), 0) into tot, nominal
    from private.bill_lines(p_visit) l
    left join public.payer_coverage pc on pc.payer_id = py.id and pc.category = l.category;
  lim := case when py.kind = 'self' or py.id is null then 0
              else least(nominal, coalesce(py.visit_cap, nominal), greatest(tot - py.copay_fixed, 0)) end;
  for r in select l.*, round(l.amount * coalesce(pc.pct, 0) / 100, 2) as cov
             from private.bill_lines(p_visit) l
             left join public.payer_coverage pc on pc.payer_id = py.id and pc.category = l.category
            order by l.ord, l.ref loop
    c := least(r.cov, lim);
    lim := lim - c;
    ord := r.ord; category := r.category; description := r.description; qty := r.qty;
    unit_price := r.unit_price; amount := r.amount; covered := c; ref := r.ref;
    return next;
  end loop;
end $$;

-- Payer for a visit when the cashier does not choose one: the active
-- payer matching the patient's rights, else the patient pays.
create function private.default_payer(p_visit uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select py.id from public.visits v
       join public.patients p on p.id = v.patient_id
       join public.payers py on py.clinic_id = v.clinic_id and py.active and py.kind = p.rights
      where v.id = p_visit and p.rights <> 'cash' order by py.id limit 1),
    (select py.id from public.visits v join public.payers py on py.clinic_id = v.clinic_id and py.kind = 'self'
      where v.id = p_visit))
$$;

create function private.method_label(p_bill uuid, p_copay numeric) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(string_agg(private.method_th(m), '+' order by m),
                  case when p_copay = 0 then 'ไม่มียอดชำระ' else 'ค้างชำระ' end)
    from (select method as m from public.payments where bill_id = p_bill group by method having sum(amount) > 0) x
$$;

-- Insert payment rows from [{method, amount, tendered?, ref?}]; returns the sum
create function private.take_payments(p_bill public.bills, p_payments jsonb, p_shift bigint) returns numeric
language plpgsql security definer set search_path = '' as $$
declare e jsonb; m text; a numeric; t numeric; s numeric := 0;
begin
  for e in select * from jsonb_array_elements(coalesce(p_payments, '[]'::jsonb)) loop
    m := e ->> 'method';
    a := round((e ->> 'amount')::numeric, 2);
    t := case when m = 'cash' then round((e ->> 'tendered')::numeric, 2) end;
    if m is null or m not in ('cash','transfer','card') then raise exception 'วิธีชำระไม่ถูกต้อง'; end if;
    if a is null or a <= 0 then raise exception 'จำนวนเงินแต่ละรายการต้องมากกว่า 0'; end if;
    if t is not null and t < a then raise exception 'รับเงินสดมาน้อยกว่ายอดที่ชำระ'; end if;
    insert into public.payments (clinic_id, bill_id, shift_id, method, kind, amount, tendered, ref)
    values (p_bill.clinic_id, p_bill.id, p_shift, m, 'pay', a, t, nullif(left(trim(e ->> 'ref'), 60), ''));
    s := s + a;
  end loop;
  return s;
end $$;

create function private.payments_sum(p_payments jsonb) returns numeric
language plpgsql immutable set search_path = '' as $$
declare s numeric; n int;
begin
  if p_payments is not null and jsonb_typeof(p_payments) <> 'array' then raise exception 'รูปแบบการชำระไม่ถูกต้อง'; end if;
  select coalesce(sum(round((e ->> 'amount')::numeric, 2)), 0), count(*) into s, n
    from jsonb_array_elements(coalesce(p_payments, '[]'::jsonb)) e;
  if n > 5 then raise exception 'แบ่งชำระได้ไม่เกิน 5 รายการ'; end if;
  return s;
end $$;

-- ---------------------------------------------------------------------
-- Visit charges: who may add, and only while the visit is open
-- ---------------------------------------------------------------------
create function private.visit_charges_guard() returns trigger
language plpgsql set search_path = '' as $$
declare st public.visit_status; s public.services;
begin
  if not private.has_role('doctor','nurse','cashier') then
    raise exception 'เพิ่มหรือลบค่าบริการได้เฉพาะแพทย์ พยาบาล หรือการเงิน';
  end if;
  select status into st from public.visits where id = coalesce(new.visit_id, old.visit_id);
  if st is null or st in ('done','cancelled') then
    raise exception 'visit นี้ปิดแล้ว แก้ค่าบริการไม่ได้ (ถ้าออกใบเสร็จแล้วต้องยกเลิกใบเสร็จก่อน)';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  new.clinic_id := (select clinic_id from public.visits where id = new.visit_id);
  select * into s from public.services where id = new.service_id;
  if s.id is null or not s.active or s.clinic_id <> new.clinic_id then
    raise exception 'ไม่พบรายการนี้ในตารางราคา หรือปิดใช้งานแล้ว';
  end if;
  new.unit_price := s.price;
  new.added_by := (select auth.uid());
  new.added_at := now();
  return new;
end $$;
create trigger visit_charges_guard before insert or delete on public.visit_charges
  for each row execute function private.visit_charges_guard();

-- ---------------------------------------------------------------------
-- Visit state machine: payment -> done needs a live bill; a voided bill
-- sends the visit back to payment (done -> payment, cashier only).
-- ---------------------------------------------------------------------
create or replace function private.visits_guard() returns trigger
language plpgsql set search_path = '' as $$
declare ok boolean;
begin
  if new.clinic_id <> old.clinic_id or new.patient_id <> old.patient_id or new.queue_no <> old.queue_no
     or new.vn <> old.vn or new.visit_date <> old.visit_date then
    raise exception 'แก้ไขข้อมูลระบุตัว visit ไม่ได้';
  end if;

  if (new.esi, new.weight, new.sys, new.dia, new.pulse, new.temp, new.rr, new.spo2, new.chief_complaint)
     is distinct from (old.esi, old.weight, old.sys, old.dia, old.pulse, old.temp, old.rr, old.spo2, old.chief_complaint)
     and not private.has_role('nurse','doctor') then
    raise exception 'บันทึกซักประวัติได้เฉพาะพยาบาลหรือแพทย์';
  end if;
  if (new.soap_s, new.soap_o, new.soap_a, new.soap_p) is distinct from (old.soap_s, old.soap_o, old.soap_a, old.soap_p)
     and not private.has_role('doctor') then
    raise exception 'บันทึก SOAP ได้เฉพาะแพทย์';
  end if;

  if new.status is distinct from old.status then
    ok := case
      when old.status = 'triage'   and new.status = 'doctor'              then private.has_role('nurse','doctor')
      when old.status = 'doctor'   and new.status in ('pharmacy','payment') then private.has_role('doctor')
      when old.status = 'pharmacy' and new.status in ('payment','doctor')  then private.has_role('pharmacist')
      when old.status = 'payment'  and new.status = 'done'                then private.has_role('cashier')
      when old.status = 'done'     and new.status = 'payment'             then private.has_role('cashier')
      when new.status = 'cancelled' and old.status not in ('done','cancelled') then private.has_role('reception')
      else false end;
    if not ok then
      raise exception 'ไม่อนุญาตให้เปลี่ยนสถานะจาก % เป็น % ในบทบาทนี้', old.status, new.status;
    end if;

    if new.status = 'doctor' and old.status = 'triage'
       and (new.esi is null or new.sys is null or new.pulse is null or new.temp is null or new.spo2 is null
            or coalesce(trim(new.chief_complaint), '') = '') then
      raise exception 'ต้องบันทึกสัญญาณชีพ ESI และอาการสำคัญก่อนส่งพบแพทย์';
    end if;
    if old.status = 'doctor' and not exists (select 1 from public.visit_diagnoses where visit_id = new.id) then
      raise exception 'ต้องลงรหัสการวินิจฉัยอย่างน้อย 1 รหัส';
    end if;
    if old.status = 'doctor' and new.status = 'pharmacy' and not exists (select 1 from public.prescriptions where visit_id = new.id) then
      raise exception 'ไม่มีรายการยา ให้ส่งการเงินแทน';
    end if;
    if old.status = 'doctor' and new.status = 'payment' and exists (select 1 from public.prescriptions where visit_id = new.id) then
      raise exception 'มีรายการยา ต้องผ่านห้องยาก่อน';
    end if;
    if old.status = 'pharmacy' and new.status = 'payment' and exists (
         select 1 from public.prescriptions r
         where r.visit_id = new.id
           and r.qty > coalesce((select sum(x.qty) from public.dispensed x where x.prescription_id = r.id), 0)) then
      raise exception 'ยังจ่ายยาไม่ครบ';
    end if;
    if new.status = 'done' and not exists (select 1 from public.bills where visit_id = new.id and voided_at is null) then
      raise exception 'ยังไม่ได้ออกใบเสร็จ';
    end if;
    if old.status = 'done' and exists (select 1 from public.bills where visit_id = new.id and voided_at is null) then
      raise exception 'ต้องยกเลิกใบเสร็จก่อน';
    end if;
    new.status_at := now();
    new.called_at := null;
  end if;
  return new;
end $$;

-- No LINE message when a voided receipt sends the visit back to payment
create or replace function private.visits_after() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.visit_status_log (clinic_id, visit_id, status) values (new.clinic_id, new.id, new.status);
  end if;
  if tg_op = 'UPDATE' and new.status is distinct from old.status and old.status <> 'done' then
    perform private.notify(new.patient_id, 'คิว ' || new.queue_no || ': ' || case new.status
      when 'doctor'   then 'ซักประวัติเรียบร้อย ตอนนี้รอพบแพทย์'
      when 'pharmacy' then 'แพทย์ตรวจเสร็จแล้ว กรุณารอรับยาที่ห้องยา ระบบจะแจ้งเมื่อถึงคิว'
      when 'payment'  then 'เชิญชำระเงินที่จุดการเงิน'
      when 'done'     then 'ชำระเงินเรียบร้อย ขอบคุณที่ใช้บริการ'
      when 'cancelled' then 'ยกเลิกคิวแล้ว'
      else 'สถานะเปลี่ยนเป็น ' || new.status end);
  end if;
  if tg_op = 'UPDATE' and new.called_at is not null and new.called_at is distinct from old.called_at then
    perform private.notify(new.patient_id, 'ถึงคิว ' || new.queue_no || ' แล้ว เชิญที่ ' || private.station(new.status));
  end if;
  return null;
end $$;

-- ---------------------------------------------------------------------
-- Billing
-- ---------------------------------------------------------------------
create function private.bill_preview(p_visit uuid, p_payer bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := private.need_role('ดูยอดชำระได้เฉพาะการเงิน', 'cashier');
        v public.visits; py public.payers; cl public.clinics; lines jsonb; tot numeric; cov numeric; dp bigint;
begin
  select * into v from public.visits where id = p_visit and clinic_id = c;
  if not found then raise exception 'ไม่พบ visit'; end if;
  dp := private.default_payer(v.id);
  select * into py from public.payers where id = coalesce(p_payer, dp) and clinic_id = c and active;
  if not found then raise exception 'ไม่พบผู้จ่ายนี้ หรือปิดใช้งานแล้ว'; end if;
  select * into cl from public.clinics where id = c;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.ord, x.ref), '[]'), coalesce(sum(x.amount), 0), coalesce(sum(x.covered), 0)
    into lines, tot, cov from private.bill_calc(v.id, py.id) x;
  return jsonb_build_object(
    'visit_id', v.id, 'status', v.status, 'payer_id', py.id, 'default_payer_id', dp,
    'lines', lines, 'total', tot, 'covered', cov, 'due', tot - cov,
    'discount_max', case when private.has_role('admin') then tot - cov else round((tot - cov) * cl.discount_max_pct / 100, 2) end,
    'shift_id', private.my_shift(),
    'outstanding', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'receipt_no', b.receipt_no, 'at', b.at,
                       'balance', b.copay - b.paid) order by b.at), '[]')
                      from public.bills b join public.visits w on w.id = b.visit_id
                     where w.patient_id = v.patient_id and b.clinic_id = c and b.voided_at is null and b.paid < b.copay));
end $$;

create function private.pay_visit(p_visit uuid, p_payments jsonb, p_payer bigint, p_discount numeric,
                                  p_discount_reason text, p_debt_note text, p_payer_ref text)
returns public.bills
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.need_role('รับชำระได้เฉพาะการเงิน', 'cashier');
        v public.visits; py public.payers; cl public.clinics; b public.bills;
        tot numeric; cov numeric; due numeric; d numeric := round(coalesce(p_discount, 0), 2); s numeric; sh bigint;
begin
  select * into v from public.visits where id = p_visit and clinic_id = c for update;
  if not found then raise exception 'ไม่พบ visit'; end if;
  if v.status <> 'payment' then raise exception 'visit นี้ไม่ได้รอชำระเงิน'; end if;
  select * into py from public.payers where id = coalesce(p_payer, private.default_payer(v.id)) and clinic_id = c and active;
  if not found then raise exception 'ไม่พบผู้จ่ายนี้ หรือปิดใช้งานแล้ว'; end if;
  select * into cl from public.clinics where id = c;
  select coalesce(sum(x.amount), 0), coalesce(sum(x.covered), 0) into tot, cov from private.bill_calc(v.id, py.id) x;
  due := tot - cov;

  if d < 0 or d > due then raise exception 'ส่วนลดต้องอยู่ระหว่าง 0 ถึงยอดที่ผู้ป่วยต้องชำระ'; end if;
  if d > 0 and length(trim(coalesce(p_discount_reason, ''))) < 3 then raise exception 'ต้องระบุเหตุผลของส่วนลด'; end if;
  if d > 0 and not private.has_role('admin') and d > round(due * cl.discount_max_pct / 100, 2) then
    raise exception 'ส่วนลดเกินเพดาน % บาท (% เปอร์เซ็นต์ของยอด) ต้องให้ผู้ดูแลระบบเป็นผู้รับชำระ',
      round(due * cl.discount_max_pct / 100, 2), cl.discount_max_pct;
  end if;

  s := private.payments_sum(p_payments);
  if s > due - d then raise exception 'ยอดรับชำระเกินยอดที่ต้องชำระ (เงินที่รับมาเกินให้ใส่ในช่อง "รับเงินมา" เพื่อคิดเงินทอน)'; end if;
  if s < due - d and length(trim(coalesce(p_debt_note, ''))) < 3 then
    raise exception 'ยอดรับชำระน้อยกว่ายอดที่ต้องชำระ ถ้าให้ค้างชำระต้องระบุหมายเหตุ';
  end if;
  if s > 0 then
    sh := private.my_shift();
    if sh is null then raise exception 'ยังไม่ได้เปิดกะการเงิน กรุณาเปิดกะก่อนรับเงิน'; end if;
  end if;

  insert into public.bills (clinic_id, visit_id, receipt_no, total, covered, copay, method, payer_id, payer_ref,
                            discount, discount_reason, debt_note, shift_id, claim_state)
  values (c, v.id, private.next_receipt(c), tot, cov, due - d, '', py.id, nullif(left(trim(p_payer_ref), 60), ''),
          d, case when d > 0 then trim(p_discount_reason) end,
          case when s < due - d then trim(p_debt_note) end, sh, case when cov > 0 then 'pending' end)
  returning * into b;

  insert into public.bill_items (clinic_id, bill_id, description, qty, unit_price, category, covered)
  select c, b.id, x.description, x.qty, x.unit_price, x.category, x.covered
    from private.bill_calc(v.id, py.id) x order by x.ord, x.ref;

  perform private.take_payments(b, p_payments, sh);
  update public.bills set paid = s, method = private.method_label(b.id, b.copay) where id = b.id returning * into b;
  update public.visits set status = 'done' where id = v.id;
  return b;
end $$;

-- Pay off an outstanding balance later (adds payments to the same receipt)
create function private.collect_payment(p_bill uuid, p_payments jsonb) returns public.bills
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.need_role('รับชำระได้เฉพาะการเงิน', 'cashier'); b public.bills; s numeric; sh bigint;
begin
  select * into b from public.bills where id = p_bill and clinic_id = c for update;
  if not found then raise exception 'ไม่พบใบเสร็จ'; end if;
  if b.voided_at is not null then raise exception 'ใบเสร็จนี้ถูกยกเลิกแล้ว'; end if;
  s := private.payments_sum(p_payments);
  if s <= 0 then raise exception 'ใส่จำนวนเงินที่รับชำระ'; end if;
  if s > b.copay - b.paid then raise exception 'ยอดรับชำระเกินยอดค้าง (ค้าง % บาท)', b.copay - b.paid; end if;
  sh := private.my_shift();
  if sh is null then raise exception 'ยังไม่ได้เปิดกะการเงิน กรุณาเปิดกะก่อนรับเงิน'; end if;
  perform private.take_payments(b, p_payments, sh);
  update public.bills set paid = paid + s, method = private.method_label(b.id, b.copay) where id = b.id returning * into b;
  return b;
end $$;

-- Void a receipt: money paid is refunded from the caller's open shift, the
-- number is kept (marked void) and the visit goes back to payment.
create function private.void_bill(p_bill uuid, p_reason text) returns public.bills
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.need_role('ยกเลิกใบเสร็จได้เฉพาะการเงิน', 'cashier'); b public.bills; sh bigint;
begin
  select * into b from public.bills where id = p_bill and clinic_id = c for update;
  if not found then raise exception 'ไม่พบใบเสร็จ'; end if;
  if b.voided_at is not null then raise exception 'ใบเสร็จนี้ถูกยกเลิกไปแล้ว'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'ต้องระบุเหตุผลการยกเลิก'; end if;
  if b.claim_state in ('submitted','paid') then
    raise exception 'ส่งเรียกเก็บผู้จ่ายไปแล้ว ยกเลิกไม่ได้ ต้องเปลี่ยนสถานะเรียกเก็บก่อน';
  end if;
  if not private.has_role('admin')
     and ((b.at at time zone 'Asia/Bangkok')::date <> private.today() or b."by" is distinct from (select auth.uid())) then
    raise exception 'ยกเลิกได้เฉพาะใบเสร็จที่ตัวเองออกวันนี้ ใบอื่นต้องให้ผู้ดูแลระบบยกเลิก';
  end if;
  perform 1 from public.visits where id = b.visit_id for update;

  if exists (select 1 from public.payments where bill_id = b.id group by method having sum(amount) > 0) then
    sh := private.my_shift();
    if sh is null then raise exception 'ต้องเปิดกะการเงินเพื่อบันทึกการคืนเงิน'; end if;
    insert into public.payments (clinic_id, bill_id, shift_id, method, kind, amount, ref)
    select c, b.id, sh, method, 'refund', -sum(amount), 'คืนเงิน ' || b.receipt_no
      from public.payments where bill_id = b.id group by method having sum(amount) > 0;
  end if;

  update public.bills set voided_at = now(), voided_by = (select auth.uid()), void_reason = trim(p_reason),
                          paid = 0, claim_state = null
   where id = b.id returning * into b;
  update public.visits set status = 'payment' where id = b.visit_id and status = 'done';
  return b;
end $$;

-- ---------------------------------------------------------------------
-- Shifts
-- ---------------------------------------------------------------------
create function private.open_shift(p_float numeric) returns public.cash_shifts
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.need_role('เปิดกะได้เฉพาะการเงิน', 'cashier'); s public.cash_shifts;
begin
  if p_float is null or p_float < 0 or p_float > 1000000 then raise exception 'เงินทอนตั้งต้นไม่ถูกต้อง'; end if;
  if private.my_shift() is not null then raise exception 'เปิดกะไว้แล้ว'; end if;
  insert into public.cash_shifts (clinic_id, opened_by, opening_float)
  values (c, (select auth.uid()), round(p_float, 2)) returning * into s;
  return s;
end $$;

create function private.shift_summary(p_shift bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := private.need_role('ดูกะได้เฉพาะการเงิน', 'cashier'); s public.cash_shifts; cash numeric;
begin
  select * into s from public.cash_shifts where id = coalesce(p_shift, private.my_shift()) and clinic_id = c;
  if not found then return null; end if;
  if s.opened_by <> (select auth.uid()) and not private.has_role('admin') then
    raise exception 'ดูได้เฉพาะกะของตัวเอง';
  end if;
  select coalesce(sum(amount), 0) into cash from public.payments where shift_id = s.id and method = 'cash';
  return jsonb_build_object(
    'shift', to_jsonb(s),
    'opened_by_name', (select display_name from public.staff where user_id = s.opened_by),
    'methods', (select coalesce(jsonb_agg(jsonb_build_object('method', m, 'pay', pay, 'refund', refund, 'net', pay - refund) order by m), '[]')
                  from (select method m, coalesce(sum(amount) filter (where kind = 'pay'), 0) pay,
                               coalesce(-sum(amount) filter (where kind = 'refund'), 0) refund
                          from public.payments where shift_id = s.id group by method) x),
    'receipts', (select count(distinct bill_id) from public.payments where shift_id = s.id and kind = 'pay'),
    'refunds', (select count(distinct bill_id) from public.payments where shift_id = s.id and kind = 'refund'),
    'cash_expected', s.opening_float + cash);
end $$;

create function private.close_shift(p_counted numeric, p_note text, p_shift bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.need_role('ปิดกะได้เฉพาะการเงิน', 'cashier'); s public.cash_shifts; expected numeric;
begin
  select * into s from public.cash_shifts where id = coalesce(p_shift, private.my_shift()) and clinic_id = c for update;
  if not found or s.closed_at is not null then raise exception 'ไม่มีกะที่เปิดอยู่'; end if;
  if s.opened_by <> (select auth.uid()) and not private.has_role('admin') then
    raise exception 'ปิดได้เฉพาะกะของตัวเอง';
  end if;
  if p_counted is null or p_counted < 0 then raise exception 'ใส่ยอดเงินสดที่นับได้'; end if;
  expected := s.opening_float + (select coalesce(sum(amount), 0) from public.payments where shift_id = s.id and method = 'cash');
  if round(p_counted, 2) <> expected and length(trim(coalesce(p_note, ''))) < 3 then
    raise exception 'เงินสด % % บาท ต้องระบุหมายเหตุ',
      case when p_counted > expected then 'เกิน' else 'ขาด' end, abs(round(p_counted, 2) - expected);
  end if;
  update public.cash_shifts set closed_at = now(), closed_by = (select auth.uid()), counted_cash = round(p_counted, 2),
                                expected_cash = expected, close_note = nullif(trim(p_note), '')
   where id = s.id;
  return private.shift_summary(s.id);
end $$;

-- ---------------------------------------------------------------------
-- Claims to payers
-- ---------------------------------------------------------------------
create function private.set_claim_state(p_bills uuid[], p_state text, p_ref text) returns int
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.need_role('จัดการเรียกเก็บได้เฉพาะการเงิน', 'cashier'); n int;
begin
  if p_state not in ('pending','submitted','paid','rejected') then raise exception 'สถานะไม่ถูกต้อง'; end if;
  if coalesce(cardinality(p_bills), 0) = 0 then raise exception 'ยังไม่ได้เลือกรายการ'; end if;
  update public.bills set claim_state = p_state, claim_at = now(),
         claim_ref = coalesce(nullif(left(trim(p_ref), 60), ''), claim_ref)
   where id = any (p_bills) and clinic_id = c and voided_at is null and covered > 0
     and (claim_state, p_state) in (('pending','submitted'), ('submitted','paid'), ('submitted','rejected'),
                                    ('submitted','pending'), ('rejected','submitted'));
  get diagnostics n = row_count;
  if n <> cardinality(p_bills) then
    raise exception 'มี % รายการที่เปลี่ยนเป็นสถานะนี้ไม่ได้ ไม่มีรายการใดถูกเปลี่ยน', cardinality(p_bills) - n;
  end if;
  return n;
end $$;

-- ---------------------------------------------------------------------
-- Report (dates are Bangkok calendar days)
-- ---------------------------------------------------------------------
create function private.finance_report(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := private.need_role('ดูรายงานการเงินได้เฉพาะการเงินหรือผู้ดูแลระบบ', 'cashier'); r jsonb;
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 1 ปี)';
  end if;
  with b as (
    select *, (at at time zone 'Asia/Bangkok')::date as d from public.bills
     where clinic_id = c and at >= (p_from::timestamp at time zone 'Asia/Bangkok')
       and at < ((p_to + 1)::timestamp at time zone 'Asia/Bangkok')
  ), live as (select * from b where voided_at is null),
  pay as (
    select *, (at at time zone 'Asia/Bangkok')::date as d from public.payments
     where clinic_id = c and at >= (p_from::timestamp at time zone 'Asia/Bangkok')
       and at < ((p_to + 1)::timestamp at time zone 'Asia/Bangkok')
  )
  select jsonb_build_object(
    'from', p_from, 'to', p_to,
    'bills', (select count(*) from live),
    'total', (select coalesce(sum(total), 0) from live),
    'covered', (select coalesce(sum(covered), 0) from live),
    'discount', (select coalesce(sum(discount), 0) from live),
    'due', (select coalesce(sum(copay), 0) from live),
    'unpaid', (select coalesce(sum(copay - paid), 0) from live),
    'collected', (select coalesce(sum(amount), 0) from pay),
    'voided', (select jsonb_build_object('n', count(*), 'total', coalesce(sum(total), 0)) from b where voided_at is not null),
    'by_method', (select coalesce(jsonb_agg(x order by x.method), '[]') from (
        select method, coalesce(sum(amount) filter (where kind = 'pay'), 0) as pay,
               coalesce(-sum(amount) filter (where kind = 'refund'), 0) as refund, sum(amount) as net
          from pay group by method) x),
    'by_category', (select coalesce(jsonb_agg(x order by x.amount desc), '[]') from (
        select i.category, sum(round(i.qty * i.unit_price, 2)) as amount, sum(i.covered) as covered
          from public.bill_items i join live on live.id = i.bill_id group by i.category) x),
    'by_payer', (select coalesce(jsonb_agg(x order by x.total desc), '[]') from (
        select coalesce(py.name, 'ไม่ระบุ (ก่อนมีระบบผู้จ่าย)') as payer, py.kind, count(*) as n,
               sum(live.total) as total, sum(live.covered) as covered
          from live left join public.payers py on py.id = live.payer_id group by py.name, py.kind) x),
    'daily', (select coalesce(jsonb_agg(x order by x.day), '[]') from (
        select g::date as day,
               (select count(*) from live where d = g::date) as bills,
               (select coalesce(sum(total), 0) from live where d = g::date) as total,
               (select coalesce(sum(covered), 0) from live where d = g::date) as covered,
               (select coalesce(sum(discount), 0) from live where d = g::date) as discount,
               (select coalesce(sum(copay), 0) from live where d = g::date) as due,
               (select coalesce(sum(amount), 0) from pay where d = g::date) as collected
          from generate_series(p_from, p_to, interval '1 day') g) x),
    'outstanding', (select jsonb_build_object('n', count(*), 'amount', coalesce(sum(copay - paid), 0))
                      from public.bills where clinic_id = c and voided_at is null and paid < copay)
  ) into r;
  return r;
end $$;

-- ---------------------------------------------------------------------
-- Public API (thin invoker wrappers; the private functions do the checks)
-- ---------------------------------------------------------------------
drop function public.pay_visit(uuid, text);

create function public.bill_preview(p_visit uuid, p_payer bigint default null) returns jsonb
language sql set search_path = '' as $$ select private.bill_preview(p_visit, p_payer) $$;

create function public.pay_visit(p_visit uuid, p_payments jsonb, p_payer bigint default null, p_discount numeric default 0,
                                 p_discount_reason text default null, p_debt_note text default null, p_payer_ref text default null)
returns public.bills
language sql set search_path = '' as $$
  select * from private.pay_visit(p_visit, p_payments, p_payer, p_discount, p_discount_reason, p_debt_note, p_payer_ref)
$$;

create function public.collect_payment(p_bill uuid, p_payments jsonb) returns public.bills
language sql set search_path = '' as $$ select * from private.collect_payment(p_bill, p_payments) $$;

create function public.void_bill(p_bill uuid, p_reason text) returns public.bills
language sql set search_path = '' as $$ select * from private.void_bill(p_bill, p_reason) $$;

create function public.open_shift(p_float numeric) returns public.cash_shifts
language sql set search_path = '' as $$ select * from private.open_shift(p_float) $$;

create function public.shift_summary(p_shift bigint default null) returns jsonb
language sql set search_path = '' as $$ select private.shift_summary(p_shift) $$;

create function public.close_shift(p_counted numeric, p_note text default null, p_shift bigint default null) returns jsonb
language sql set search_path = '' as $$ select private.close_shift(p_counted, p_note, p_shift) $$;

create function public.set_claim_state(p_bills uuid[], p_state text, p_ref text default null) returns int
language sql set search_path = '' as $$ select private.set_claim_state(p_bills, p_state, p_ref) $$;

create function public.finance_report(p_from date, p_to date) returns jsonb
language sql set search_path = '' as $$ select private.finance_report(p_from, p_to) $$;

-- ---------------------------------------------------------------------
-- RLS, audit, grants
-- ---------------------------------------------------------------------
alter table public.services enable row level security;
alter table public.visit_charges enable row level security;
alter table public.payers enable row level security;
alter table public.payer_coverage enable row level security;
alter table public.cash_shifts enable row level security;
alter table public.payments enable row level security;
alter table public.receipt_counters enable row level security;

create policy "staff read own clinic" on public.services for select to authenticated
  using (clinic_id = (select private.my_clinic()));
create policy "admin adds services" on public.services for insert to authenticated
  with check (clinic_id = (select private.my_clinic()) and (select private.has_role('admin')));
create policy "admin updates services" on public.services for update to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.has_role('admin')))
  with check (clinic_id = (select private.my_clinic()));

create policy "staff read own clinic" on public.visit_charges for select to authenticated
  using (clinic_id = (select private.my_clinic()));
create policy "care staff add charges" on public.visit_charges for insert to authenticated
  with check (clinic_id = (select private.my_clinic()) and (select private.has_role('doctor','nurse','cashier')));
create policy "care staff remove charges" on public.visit_charges for delete to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.has_role('doctor','nurse','cashier')));

create policy "staff read own clinic" on public.payers for select to authenticated
  using (clinic_id = (select private.my_clinic()));
create policy "admin adds payers" on public.payers for insert to authenticated
  with check (clinic_id = (select private.my_clinic()) and (select private.has_role('admin')));
create policy "admin updates payers" on public.payers for update to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.has_role('admin')))
  with check (clinic_id = (select private.my_clinic()));

create policy "staff read own clinic" on public.payer_coverage for select to authenticated
  using (clinic_id = (select private.my_clinic()));
create policy "admin adds coverage" on public.payer_coverage for insert to authenticated
  with check (clinic_id = (select private.my_clinic()) and (select private.has_role('admin')));
create policy "admin updates coverage" on public.payer_coverage for update to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.has_role('admin')))
  with check (clinic_id = (select private.my_clinic()));
create policy "admin removes coverage" on public.payer_coverage for delete to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.has_role('admin')));

create policy "cashier reads shifts" on public.cash_shifts for select to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.has_role('cashier')));
create policy "cashier reads payments" on public.payments for select to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.has_role('cashier')));

-- bills and bill_items are written only by the functions above
drop policy "cashier bills" on public.bills;
drop policy "cashier bill items" on public.bill_items;

do $$
declare t text;
begin
  foreach t in array array['services','visit_charges','payers','payer_coverage','cash_shifts','payments'] loop
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$I
                    for each row execute function private.audit_row()', t);
  end loop;
end $$;

revoke all on public.services, public.visit_charges, public.payers, public.payer_coverage,
  public.cash_shifts, public.payments, public.receipt_counters from anon, authenticated;
grant select, insert, update on public.services, public.payers to authenticated;
grant select, insert, delete on public.visit_charges to authenticated;
grant select, insert, update, delete on public.payer_coverage to authenticated;
grant select on public.cash_shifts, public.payments to authenticated;
revoke insert, update, delete on public.bills, public.bill_items from authenticated;

revoke all on function private.need_role(text, public.staff_role[]), private.my_shift(), private.method_th(text),
  private.next_receipt(uuid), private.bill_lines(uuid), private.bill_calc(uuid, bigint), private.default_payer(uuid),
  private.method_label(uuid, numeric), private.take_payments(public.bills, jsonb, bigint), private.payments_sum(jsonb),
  private.bill_preview(uuid, bigint), private.pay_visit(uuid, jsonb, bigint, numeric, text, text, text),
  private.collect_payment(uuid, jsonb), private.void_bill(uuid, text), private.open_shift(numeric),
  private.shift_summary(bigint), private.close_shift(numeric, text, bigint),
  private.set_claim_state(uuid[], text, text), private.finance_report(date, date),
  private.clinic_self_payer(), private.payers_guard(), private.coverage_guard(), private.visit_charges_guard()
  from public;
grant execute on function private.bill_preview(uuid, bigint), private.pay_visit(uuid, jsonb, bigint, numeric, text, text, text),
  private.collect_payment(uuid, jsonb), private.void_bill(uuid, text), private.open_shift(numeric),
  private.shift_summary(bigint), private.close_shift(numeric, text, bigint),
  private.set_claim_state(uuid[], text, text), private.finance_report(date, date)
  to authenticated;

revoke all on function public.bill_preview(uuid, bigint), public.pay_visit(uuid, jsonb, bigint, numeric, text, text, text),
  public.collect_payment(uuid, jsonb), public.void_bill(uuid, text), public.open_shift(numeric),
  public.shift_summary(bigint), public.close_shift(numeric, text, bigint),
  public.set_claim_state(uuid[], text, text), public.finance_report(date, date)
  from public, anon;
grant execute on function public.bill_preview(uuid, bigint), public.pay_visit(uuid, jsonb, bigint, numeric, text, text, text),
  public.collect_payment(uuid, jsonb), public.void_bill(uuid, text), public.open_shift(numeric),
  public.shift_summary(bigint), public.close_shift(numeric, text, bigint),
  public.set_claim_state(uuid[], text, text), public.finance_report(date, date)
  to authenticated;
