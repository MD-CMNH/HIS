-- =====================================================================
-- Medical certificates, and orders to the physiotherapy and X-ray
-- departments.
--   * med_certs: issued only by a doctor through issue_cert(); numbered
--     MC<yy>-<nnnnn> per clinic and Buddhist year; doctor name and
--     licence are copied at issue; never deleted (void with a reason);
--     reprints are counted. Issued during an open visit, the matching
--     certificate fee is added to the bill.
--   * service_orders: a doctor orders physiotherapy (a course of N
--     sessions) or an X-ray. Physiotherapists record each session (pain
--     before/after, treatment, minutes); radiographers attach images
--     (patient_documents.order_id) and the report.
--   * Everything is read by clinical staff of the clinic only; all writes
--     go through the functions below and are audited.
-- =====================================================================

-- ---------------------------------------------------------------------
-- staff licence number (printed on certificates)
-- ---------------------------------------------------------------------
alter table public.staff add column license_no text check (length(license_no) <= 40);

-- ---------------------------------------------------------------------
-- physiotherapy can be priced and billed like other services
-- ---------------------------------------------------------------------
alter table public.services drop constraint services_category_check;
alter table public.services add constraint services_category_check
  check (category in ('procedure','lab','xray','physio','supply','cert','other'));
alter table public.payer_coverage drop constraint payer_coverage_category_check;
alter table public.payer_coverage add constraint payer_coverage_category_check
  check (category in ('consult','drug','procedure','lab','xray','physio','supply','cert','other'));
alter table public.bill_items drop constraint bill_items_category_check;
alter table public.bill_items add constraint bill_items_category_check
  check (category in ('consult','drug','procedure','lab','xray','physio','supply','cert','other'));

-- physiotherapists and radiographers add charges for their own work
create or replace function private.visit_charges_guard() returns trigger
language plpgsql set search_path = '' as $$
declare st public.visit_status; s public.services;
begin
  if not private.has_role('doctor','nurse','cashier','physio','radiology') then
    raise exception 'เพิ่มหรือลบค่าบริการได้เฉพาะแพทย์ พยาบาล การเงิน กายภาพ หรือเอกซเรย์';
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
drop policy "care staff add charges" on public.visit_charges;
drop policy "care staff remove charges" on public.visit_charges;
create policy "care staff add charges" on public.visit_charges for insert to authenticated
  with check (clinic_id = (select private.my_clinic())
              and (select private.has_role('doctor','nurse','cashier','physio','radiology')));
create policy "care staff remove charges" on public.visit_charges for delete to authenticated
  using (clinic_id = (select private.my_clinic())
         and (select private.has_role('doctor','nurse','cashier','physio','radiology')));

-- ---------------------------------------------------------------------
-- medical certificates
-- ---------------------------------------------------------------------
create table public.cert_counters (
  clinic_id uuid not null references public.clinics (id),
  year_be   int  not null,
  n         int  not null,
  primary key (clinic_id, year_be)
);
alter table public.cert_counters enable row level security;
revoke all on public.cert_counters from anon, authenticated;

create table public.med_certs (
  id             uuid primary key default gen_random_uuid(),
  clinic_id      uuid not null references public.clinics (id),
  patient_id     uuid not null references public.patients (id),
  visit_id       uuid references public.visits (id),
  cert_no        text not null,
  kind           text not null check (kind in ('general', 'work', 'driving')),
  exam_date      date not null,
  address        text check (length(address) <= 300),
  weight         numeric(5,1) check (weight > 0 and weight < 400),
  height         numeric(5,1) check (height > 30 and height < 260),
  sys            smallint check (sys between 30 and 300),
  dia            smallint check (dia between 10 and 200),
  pulse          smallint check (pulse between 10 and 300),
  history        text check (length(history) <= 2000),
  findings       text check (length(findings) <= 2000),
  diagnosis      text check (length(diagnosis) <= 1000),
  opinion        text check (length(opinion) <= 2000),
  rest_from      date,
  rest_to        date,
  no_listed_disease boolean,
  doctor_id      uuid not null,
  doctor_name    text not null,
  doctor_license text not null,
  issued_at      timestamptz not null default now(),
  printed_count  int not null default 0,
  voided_at      timestamptz,
  voided_by      uuid,
  void_reason    text,
  unique (clinic_id, cert_no),
  check (rest_to is null or (rest_from is not null and rest_to >= rest_from and rest_to - rest_from <= 365))
);
create index med_certs_patient_idx on public.med_certs (patient_id, issued_at desc);
create index med_certs_visit_idx on public.med_certs (visit_id);
alter table public.med_certs enable row level security;
revoke all on public.med_certs from anon, authenticated;
grant select on public.med_certs to authenticated;
create policy "clinical staff read certificates" on public.med_certs for select to authenticated
  using (clinic_id = (select private.my_clinic_clinical()));
create trigger med_certs_audit after insert or update on public.med_certs
  for each row execute function private.audit_row();

create function private.issue_cert(p jsonb) returns public.med_certs
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.need_role('ออกใบรับรองแพทย์ได้เฉพาะแพทย์', 'doctor');
        me uuid := (select auth.uid()); pt public.patients; v public.visits; r public.med_certs;
        y int := extract(year from private.today())::int + 543; n int; lic text; svc bigint;
begin
  select * into pt from public.patients where id = (p ->> 'patient_id')::uuid and clinic_id = c;
  if pt.id is null then raise exception 'ไม่พบผู้ป่วยในคลินิกนี้'; end if;
  if p ->> 'visit_id' is not null then
    select * into v from public.visits where id = (p ->> 'visit_id')::uuid and patient_id = pt.id and clinic_id = c;
    if v.id is null then raise exception 'ครั้งที่มารับบริการไม่ตรงกับผู้ป่วย'; end if;
  end if;
  lic := nullif(trim(coalesce(p ->> 'doctor_license', '')), '');
  if lic is null then select license_no into lic from public.staff where user_id = me; end if;
  if lic is null then raise exception 'ต้องระบุเลขที่ใบอนุญาตประกอบวิชาชีพเวชกรรม'; end if;
  update public.staff set license_no = lic where user_id = me and license_no is distinct from lic;

  insert into public.cert_counters as k (clinic_id, year_be, n) values (c, y, 1)
  on conflict (clinic_id, year_be) do update set n = k.n + 1 returning k.n into n;

  insert into public.med_certs (clinic_id, patient_id, visit_id, cert_no, kind, exam_date, address,
    weight, height, sys, dia, pulse, history, findings, diagnosis, opinion, rest_from, rest_to,
    no_listed_disease, doctor_id, doctor_name, doctor_license)
  values (c, pt.id, v.id, format('MC%s-%s', y % 100, lpad(n::text, 5, '0')), p ->> 'kind',
    coalesce((p ->> 'exam_date')::date, private.today()), nullif(trim(p ->> 'address'), ''),
    (p ->> 'weight')::numeric, (p ->> 'height')::numeric, (p ->> 'sys')::smallint, (p ->> 'dia')::smallint,
    (p ->> 'pulse')::smallint, nullif(trim(p ->> 'history'), ''), nullif(trim(p ->> 'findings'), ''),
    nullif(trim(p ->> 'diagnosis'), ''), nullif(trim(p ->> 'opinion'), ''),
    (p ->> 'rest_from')::date, (p ->> 'rest_to')::date, (p ->> 'no_listed_disease')::boolean,
    me, private.my_name(), lic)
  returning * into r;

  -- certificate fee on the open visit (price from the price list)
  if v.id is not null and v.status not in ('done', 'cancelled') then
    select id into svc from public.services
     where clinic_id = c and active and code = case r.kind when 'general' then 'CERT' when 'work' then 'CERT-W' else 'CERT-D' end;
    if svc is null then
      select id into svc from public.services where clinic_id = c and active and code = 'CERT';
    end if;
    if svc is not null then
      insert into public.visit_charges (visit_id, service_id, qty, unit_price) values (v.id, svc, 1, 0);
    end if;
  end if;
  return r;
end $$;

create function private.void_cert(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.my_clinic_clinical(); r public.med_certs;
begin
  select * into r from public.med_certs where id = p_id and clinic_id = c;
  if r.id is null then raise exception 'ไม่พบใบรับรองแพทย์'; end if;
  if r.doctor_id <> (select auth.uid()) and not private.has_role('admin') then
    raise exception 'ยกเลิกได้เฉพาะแพทย์ผู้ออก หรือผู้ดูแลระบบ';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'ต้องระบุเหตุผลที่ยกเลิก'; end if;
  update public.med_certs set voided_at = now(), voided_by = (select auth.uid()), void_reason = trim(p_reason)
   where id = p_id and voided_at is null;
end $$;

-- each print after the first is a copy; the count is shown on the paper
create function private.cert_printed(p_id uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.my_clinic_clinical(); k int;
begin
  update public.med_certs set printed_count = printed_count + 1
   where id = p_id and clinic_id = c and voided_at is null returning printed_count into k;
  if k is null then raise exception 'ไม่พบใบรับรองแพทย์ หรือถูกยกเลิกแล้ว'; end if;
  return k;
end $$;

-- ---------------------------------------------------------------------
-- department orders: physiotherapy and X-ray
-- ---------------------------------------------------------------------
create table public.service_orders (
  id               uuid primary key default gen_random_uuid(),
  clinic_id        uuid not null references public.clinics (id),
  patient_id       uuid not null references public.patients (id),
  visit_id         uuid references public.visits (id),
  dept             text not null check (dept in ('physio', 'xray')),
  item             text not null check (length(trim(item)) between 1 and 200),
  indication       text check (length(indication) <= 1000),
  sessions         smallint not null default 1 check (sessions between 1 and 60),
  status           text not null default 'ordered' check (status in ('ordered', 'in_progress', 'done', 'cancelled')),
  ordered_by       uuid not null,
  ordered_at       timestamptz not null default now(),
  result           text check (length(result) <= 4000),
  result_by        uuid,
  result_at        timestamptz,
  done_at          timestamptz,
  cancelled_by     uuid,
  cancelled_reason text
);
create index service_orders_work_idx on public.service_orders (clinic_id, dept, status);
create index service_orders_patient_idx on public.service_orders (patient_id, ordered_at desc);
create index service_orders_visit_idx on public.service_orders (visit_id);

create table public.pt_sessions (
  id          bigint generated always as identity primary key,
  clinic_id   uuid not null references public.clinics (id),
  order_id    uuid not null references public.service_orders (id),
  patient_id  uuid not null references public.patients (id),
  visit_id    uuid references public.visits (id),
  session_no  smallint not null,
  at          timestamptz not null default now(),
  by          uuid not null,
  pain_before smallint check (pain_before between 0 and 10),
  pain_after  smallint check (pain_after between 0 and 10),
  minutes     smallint check (minutes between 1 and 300),
  treatment   text not null check (length(trim(treatment)) between 1 and 2000),
  note        text check (length(note) <= 2000),
  unique (order_id, session_no)
);
create index pt_sessions_order_idx on public.pt_sessions (order_id);
create index pt_sessions_patient_idx on public.pt_sessions (patient_id);
create index pt_sessions_visit_idx on public.pt_sessions (visit_id);

alter table public.service_orders enable row level security;
alter table public.pt_sessions enable row level security;
revoke all on public.service_orders, public.pt_sessions from anon, authenticated;
grant select on public.service_orders, public.pt_sessions to authenticated;
create policy "clinical staff read orders" on public.service_orders for select to authenticated
  using (clinic_id = (select private.my_clinic_clinical()));
create policy "clinical staff read sessions" on public.pt_sessions for select to authenticated
  using (clinic_id = (select private.my_clinic_clinical()));
create trigger service_orders_audit after insert or update on public.service_orders
  for each row execute function private.audit_row();
create trigger pt_sessions_audit after insert or update on public.pt_sessions
  for each row execute function private.audit_row();

create function private.order_service(p_visit uuid, p_dept text, p_item text, p_indication text, p_sessions int)
returns public.service_orders
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.need_role('สั่งกายภาพหรือเอกซเรย์ได้เฉพาะแพทย์', 'doctor');
        v public.visits; o public.service_orders;
begin
  select * into v from public.visits where id = p_visit and clinic_id = c;
  if v.id is null then raise exception 'ไม่พบครั้งที่มารับบริการ'; end if;
  if p_dept = 'xray' then p_sessions := 1; end if;
  insert into public.service_orders (clinic_id, patient_id, visit_id, dept, item, indication, sessions, ordered_by)
  values (c, v.patient_id, v.id, p_dept, trim(p_item), nullif(trim(p_indication), ''), coalesce(p_sessions, 1), (select auth.uid()))
  returning * into o;
  return o;
end $$;

-- the department of an order, checked against the caller's role
create function private.order_for_dept(p_order uuid) returns public.service_orders
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.my_clinic_clinical(); o public.service_orders;
begin
  select * into o from public.service_orders where id = p_order and clinic_id = c for update;
  if o.id is null then raise exception 'ไม่พบคำสั่ง'; end if;
  if not private.has_role('doctor', case o.dept when 'physio' then 'physio' else 'radiology' end::public.staff_role) then
    raise exception 'ไม่มีสิทธิ์บันทึกงานของแผนกนี้';
  end if;
  if o.status in ('done', 'cancelled') then raise exception 'คำสั่งนี้ปิดแล้ว'; end if;
  return o;
end $$;

create function private.record_pt_session(p_order uuid, p_pain_before int, p_pain_after int, p_minutes int,
                                          p_treatment text, p_note text) returns public.pt_sessions
language plpgsql security definer set search_path = '' as $$
declare o public.service_orders := private.order_for_dept(p_order); s public.pt_sessions; n int; v uuid;
begin
  if o.dept <> 'physio' then raise exception 'คำสั่งนี้ไม่ใช่กายภาพบำบัด'; end if;
  select count(*) + 1 into n from public.pt_sessions where order_id = o.id;
  -- today's open visit of the patient, if any (for billing)
  select id into v from public.visits
   where patient_id = o.patient_id and visit_date = private.today() and status not in ('done', 'cancelled');
  insert into public.pt_sessions (clinic_id, order_id, patient_id, visit_id, session_no, by,
                                  pain_before, pain_after, minutes, treatment, note)
  values (o.clinic_id, o.id, o.patient_id, v, n, (select auth.uid()), p_pain_before, p_pain_after, p_minutes,
          trim(p_treatment), nullif(trim(p_note), ''))
  returning * into s;
  update public.service_orders
     set status = case when n >= sessions then 'done' else 'in_progress' end,
         done_at = case when n >= sessions then now() end
   where id = o.id;
  return s;
end $$;

create function private.report_xray(p_order uuid, p_result text) returns void
language plpgsql security definer set search_path = '' as $$
declare o public.service_orders := private.order_for_dept(p_order);
begin
  if o.dept <> 'xray' then raise exception 'คำสั่งนี้ไม่ใช่เอกซเรย์'; end if;
  if coalesce(trim(p_result), '') = '' then raise exception 'ต้องกรอกผลการตรวจ'; end if;
  update public.service_orders
     set result = trim(p_result), result_by = (select auth.uid()), result_at = now(), status = 'done', done_at = now()
   where id = o.id;
end $$;

-- physiotherapy course ended early (e.g. recovered); X-ray seen, no report
create function private.close_order(p_order uuid, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare o public.service_orders := private.order_for_dept(p_order);
begin
  update public.service_orders
     set status = 'done', done_at = now(),
         result = coalesce(result, nullif(trim(p_note), '')),
         result_by = coalesce(result_by, case when nullif(trim(p_note), '') is not null then (select auth.uid()) end),
         result_at = coalesce(result_at, case when nullif(trim(p_note), '') is not null then now() end)
   where id = o.id;
end $$;

create function private.cancel_order(p_order uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare o public.service_orders := private.order_for_dept(p_order);
begin
  if coalesce(trim(p_reason), '') = '' then raise exception 'ต้องระบุเหตุผลที่ยกเลิก'; end if;
  update public.service_orders
     set status = 'cancelled', cancelled_by = (select auth.uid()), cancelled_reason = trim(p_reason)
   where id = o.id;
end $$;

-- ---------------------------------------------------------------------
-- documents: physio/X-ray staff upload too, and files can belong to an order
-- ---------------------------------------------------------------------
alter table public.patient_documents add column order_id uuid references public.service_orders (id);
create index patient_documents_order_idx on public.patient_documents (order_id);

create or replace function private.document_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.patients where id = new.patient_id and clinic_id = new.clinic_id) then
    raise exception 'ไม่พบผู้ป่วยในคลินิกนี้';
  end if;
  if new.visit_id is not null and not exists (
    select 1 from public.visits where id = new.visit_id and patient_id = new.patient_id and clinic_id = new.clinic_id) then
    raise exception 'ครั้งที่มารับบริการไม่ตรงกับผู้ป่วย';
  end if;
  if new.order_id is not null and not exists (
    select 1 from public.service_orders where id = new.order_id and patient_id = new.patient_id and clinic_id = new.clinic_id) then
    raise exception 'คำสั่งตรวจไม่ตรงกับผู้ป่วย';
  end if;
  return new;
end $$;

drop policy "front staff add documents" on public.patient_documents;
create policy "care staff add documents" on public.patient_documents for insert to authenticated
  with check (
    clinic_id = (select private.my_clinic_clinical())
    and (select private.has_role('reception', 'nurse', 'doctor', 'physio', 'radiology'))
    and uploaded_by = (select auth.uid())
    and removed_at is null
    and path like clinic_id::text || '/' || patient_id::text || '/%'
  );
drop policy "front staff upload patient docs" on storage.objects;
create policy "care staff upload patient docs" on storage.objects for insert to authenticated
  with check (bucket_id = 'patient-docs'
              and (storage.foldername(name))[1] = (select private.my_clinic_clinical())::text
              and (select private.has_role('reception', 'nurse', 'doctor', 'physio', 'radiology')));

-- ---------------------------------------------------------------------
-- public wrappers (run as the caller) and grants
-- ---------------------------------------------------------------------
create function public.issue_cert(p jsonb) returns public.med_certs
language sql set search_path = '' as $$ select private.issue_cert(p) $$;
create function public.void_cert(p_id uuid, p_reason text) returns void
language sql set search_path = '' as $$ select private.void_cert(p_id, p_reason) $$;
create function public.cert_printed(p_id uuid) returns int
language sql set search_path = '' as $$ select private.cert_printed(p_id) $$;
create function public.order_service(p_visit uuid, p_dept text, p_item text, p_indication text, p_sessions int)
returns public.service_orders
language sql set search_path = '' as $$ select private.order_service(p_visit, p_dept, p_item, p_indication, p_sessions) $$;
create function public.record_pt_session(p_order uuid, p_pain_before int, p_pain_after int, p_minutes int,
                                         p_treatment text, p_note text) returns public.pt_sessions
language sql set search_path = '' as $$
  select private.record_pt_session(p_order, p_pain_before, p_pain_after, p_minutes, p_treatment, p_note) $$;
create function public.report_xray(p_order uuid, p_result text) returns void
language sql set search_path = '' as $$ select private.report_xray(p_order, p_result) $$;
create function public.close_order(p_order uuid, p_note text) returns void
language sql set search_path = '' as $$ select private.close_order(p_order, p_note) $$;
create function public.cancel_order(p_order uuid, p_reason text) returns void
language sql set search_path = '' as $$ select private.cancel_order(p_order, p_reason) $$;

do $$
declare f text;
begin
  foreach f in array array[
    'private.issue_cert(jsonb)', 'private.void_cert(uuid,text)', 'private.cert_printed(uuid)',
    'private.order_service(uuid,text,text,text,int)', 'private.order_for_dept(uuid)',
    'private.record_pt_session(uuid,int,int,int,text,text)', 'private.report_xray(uuid,text)',
    'private.close_order(uuid,text)', 'private.cancel_order(uuid,text)',
    'public.issue_cert(jsonb)', 'public.void_cert(uuid,text)', 'public.cert_printed(uuid)',
    'public.order_service(uuid,text,text,text,int)', 'public.record_pt_session(uuid,int,int,int,text,text)',
    'public.report_xray(uuid,text)', 'public.close_order(uuid,text)', 'public.cancel_order(uuid,text)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
