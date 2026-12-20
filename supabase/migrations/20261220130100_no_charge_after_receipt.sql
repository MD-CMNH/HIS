-- Pay first: once the receipt is out, the visit's charges are fixed. A fee
-- for work done after payment needs the receipt voided and issued again.
-- Certificates issued after payment are recorded without the automatic fee.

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
  if exists (select 1 from public.bills where visit_id = coalesce(new.visit_id, old.visit_id) and voided_at is null) then
    raise exception 'ออกใบเสร็จแล้ว แก้ค่าบริการไม่ได้ ต้องให้การเงินยกเลิกใบเสร็จก่อน';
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

create or replace function private.issue_cert(p jsonb) returns public.med_certs
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.need_role('ออกใบรับรองแพทย์ได้เฉพาะแพทย์', 'doctor');
        me uuid := (select auth.uid()); pt public.patients; v public.visits; r public.med_certs;
        y int := extract(year from private.today())::int + 543; n int; lic text; svc bigint; ch bigint;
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
  if v.id is not null and v.status in ('triage', 'doctor', 'payment') then -- not yet paid
    select id into svc from public.services
     where clinic_id = c and active and code = case r.kind when 'general' then 'CERT' when 'work' then 'CERT-W' else 'CERT-D' end;
    if svc is null then
      select id into svc from public.services where clinic_id = c and active and code = 'CERT';
    end if;
    if svc is not null then
      insert into public.visit_charges (visit_id, service_id, qty, unit_price) values (v.id, svc, 1, 0)
      returning id into ch;
      update public.med_certs set charge_id = ch where id = r.id returning * into r;
    end if;
  end if;
  return r;
end $$;

create or replace function private.void_cert(p_id uuid, p_reason text) returns void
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
  -- fee off the bill while the visit is open and not yet paid
  if r.voided_at is null and r.charge_id is not null and exists (
      select 1 from public.visits where id = r.visit_id and status not in ('done', 'cancelled'))
     and not exists (select 1 from public.bills where visit_id = r.visit_id and voided_at is null) then
    delete from public.visit_charges where id = r.charge_id;
  end if;
end $$;
