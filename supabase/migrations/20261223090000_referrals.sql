-- Referral letters to another clinic or hospital.
--   * issued only by a doctor through issue_referral(); numbered
--     RF<yy>-<nnnnn> per clinic and Buddhist year; the doctor's name and
--     licence and the patient's drug allergies are copied at issue
--   * never edited or deleted (void with a reason); reprints are counted
--   * no fee is added to the bill

create table public.referral_counters (
  clinic_id uuid not null references public.clinics (id),
  year_be   int  not null,
  n         int  not null,
  primary key (clinic_id, year_be)
);
alter table public.referral_counters enable row level security;
revoke all on public.referral_counters from anon, authenticated;

create table public.referrals (
  id             uuid primary key default gen_random_uuid(),
  clinic_id      uuid not null references public.clinics (id),
  patient_id     uuid not null references public.patients (id),
  visit_id       uuid references public.visits (id),
  ref_no         text not null,
  urgency        text not null check (urgency in ('routine', 'urgent', 'emergency')),
  purpose        text not null check (purpose in ('treat', 'consult', 'investigate', 'admit', 'rights')),
  to_kind        text not null check (to_kind in ('hospital', 'clinic')),
  to_name        text not null check (length(trim(to_name)) between 2 and 200),
  to_dept        text check (length(to_dept) <= 200),
  to_contact     text check (length(to_contact) <= 200),
  transport      text not null check (transport in ('self', 'relative', 'ambulance')),
  reason         text not null check (length(trim(reason)) between 1 and 2000),
  history        text check (length(history) <= 4000),
  findings       text check (length(findings) <= 4000),
  diagnosis      text not null check (length(trim(diagnosis)) between 1 and 1000),
  treatment      text check (length(treatment) <= 4000),
  meds           text check (length(meds) <= 2000),
  allergies      text not null,
  doctor_id      uuid not null,
  doctor_name    text not null,
  doctor_license text not null,
  issued_at      timestamptz not null default now(),
  printed_count  int not null default 0,
  voided_at      timestamptz,
  voided_by      uuid,
  void_reason    text,
  unique (clinic_id, ref_no)
);
create index referrals_patient_idx on public.referrals (patient_id, issued_at desc);
create index referrals_visit_idx on public.referrals (visit_id);
alter table public.referrals enable row level security;
revoke all on public.referrals from anon, authenticated;
grant select on public.referrals to authenticated;
create policy "clinical staff read referrals" on public.referrals for select to authenticated
  using (clinic_id = (select private.my_clinic_clinical()));
create trigger referrals_audit after insert or update on public.referrals
  for each row execute function private.audit_row();

create function private.issue_referral(p jsonb) returns public.referrals
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.need_role('ออกใบส่งตัวได้เฉพาะแพทย์', 'doctor');
        me uuid := (select auth.uid()); pt public.patients; v uuid; r public.referrals;
        y int := extract(year from private.today())::int + 543; n int; lic text; al text;
begin
  select * into pt from public.patients where id = (p ->> 'patient_id')::uuid and clinic_id = c;
  if pt.id is null then raise exception 'ไม่พบผู้ป่วยในคลินิกนี้'; end if;
  if p ->> 'visit_id' is not null then
    select id into v from public.visits where id = (p ->> 'visit_id')::uuid and patient_id = pt.id and clinic_id = c;
    if v is null then raise exception 'ครั้งที่มารับบริการไม่ตรงกับผู้ป่วย'; end if;
  end if;
  if coalesce(trim(p ->> 'to_name'), '') = '' then raise exception 'ต้องระบุสถานพยาบาลปลายทาง'; end if;
  if coalesce(trim(p ->> 'reason'), '') = '' then raise exception 'ต้องระบุเหตุผลที่ส่งตัว'; end if;
  if coalesce(trim(p ->> 'diagnosis'), '') = '' then raise exception 'ต้องระบุการวินิจฉัย'; end if;
  lic := nullif(trim(coalesce(p ->> 'doctor_license', '')), '');
  if lic is null then select license_no into lic from public.staff where user_id = me; end if;
  if lic is null then raise exception 'ต้องระบุเลขที่ใบอนุญาตประกอบวิชาชีพเวชกรรม'; end if;
  update public.staff set license_no = lic where user_id = me and license_no is distinct from lic;

  -- from the record, not from the form: a wrong "no allergy" is dangerous
  select string_agg(agent || coalesce(' (' || nullif(trim(reaction), '') || ')', ''), ', ' order by id) into al
    from public.patient_allergies where patient_id = pt.id;
  al := coalesce(al, case when pt.allergy_status = 'none' then 'ไม่มีประวัติแพ้ยา (ซักแล้ว)' else 'มีประวัติแพ้ยา ไม่ทราบรายการ' end);

  insert into public.referral_counters as k (clinic_id, year_be, n) values (c, y, 1)
  on conflict (clinic_id, year_be) do update set n = k.n + 1 returning k.n into n;

  insert into public.referrals (clinic_id, patient_id, visit_id, ref_no, urgency, purpose, to_kind, to_name, to_dept,
    to_contact, transport, reason, history, findings, diagnosis, treatment, meds, allergies, doctor_id, doctor_name, doctor_license)
  values (c, pt.id, v, format('RF%s-%s', y % 100, lpad(n::text, 5, '0')), p ->> 'urgency', p ->> 'purpose', p ->> 'to_kind',
    trim(p ->> 'to_name'), nullif(trim(p ->> 'to_dept'), ''), nullif(trim(p ->> 'to_contact'), ''), p ->> 'transport',
    trim(p ->> 'reason'), nullif(trim(p ->> 'history'), ''), nullif(trim(p ->> 'findings'), ''), trim(p ->> 'diagnosis'),
    nullif(trim(p ->> 'treatment'), ''), nullif(trim(p ->> 'meds'), ''), al, me, private.my_name(), lic)
  returning * into r;
  return r;
end $$;

create function private.void_referral(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.my_clinic_clinical(); r public.referrals;
begin
  select * into r from public.referrals where id = p_id and clinic_id = c;
  if r.id is null then raise exception 'ไม่พบใบส่งตัว'; end if;
  if r.doctor_id <> (select auth.uid()) and not private.has_role('admin') then
    raise exception 'ยกเลิกได้เฉพาะแพทย์ผู้ออก หรือผู้ดูแลระบบ';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'ต้องระบุเหตุผลที่ยกเลิก'; end if;
  update public.referrals set voided_at = now(), voided_by = (select auth.uid()), void_reason = trim(p_reason)
   where id = p_id and voided_at is null;
end $$;

create function private.referral_printed(p_id uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.my_clinic_clinical(); k int;
begin
  update public.referrals set printed_count = printed_count + 1
   where id = p_id and clinic_id = c and voided_at is null returning printed_count into k;
  if k is null then raise exception 'ไม่พบใบส่งตัว หรือถูกยกเลิกแล้ว'; end if;
  return k;
end $$;

create function public.issue_referral(p jsonb) returns public.referrals
language sql set search_path = '' as $$ select private.issue_referral(p) $$;
create function public.void_referral(p_id uuid, p_reason text) returns void
language sql set search_path = '' as $$ select private.void_referral(p_id, p_reason) $$;
create function public.referral_printed(p_id uuid) returns int
language sql set search_path = '' as $$ select private.referral_printed(p_id) $$;

do $$
declare f text;
begin
  foreach f in array array[
    'private.issue_referral(jsonb)', 'private.void_referral(uuid,text)', 'private.referral_printed(uuid)',
    'public.issue_referral(jsonb)', 'public.void_referral(uuid,text)', 'public.referral_printed(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
