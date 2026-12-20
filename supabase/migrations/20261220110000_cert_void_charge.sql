-- A voided certificate also takes its fee off the bill, while the visit is
-- still open (after the receipt, the cashier handles it with a void/refund).

alter table public.med_certs add column charge_id bigint references public.visit_charges (id) on delete set null;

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
  if v.id is not null and v.status not in ('done', 'cancelled') then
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
  -- fee off the bill while the visit is open
  if r.voided_at is null and r.charge_id is not null and exists (
      select 1 from public.visits where id = r.visit_id and status not in ('done', 'cancelled')) then
    delete from public.visit_charges where id = r.charge_id;
  end if;
end $$;
