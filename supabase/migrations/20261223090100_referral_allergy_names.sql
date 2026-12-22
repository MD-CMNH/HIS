-- Allergies are stored as codes (g:penicillin, d:PARA500): print the drug or
-- group name on the referral letter.
create or replace function private.issue_referral(p jsonb) returns public.referrals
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
  select string_agg(case when a.agent like 'g:%' then coalesce('กลุ่ม ' || g.name, a.agent) else coalesce(d.name, a.agent) end
                    || coalesce(' (' || nullif(trim(a.reaction), '') || ')', ''), ', ' order by a.id) into al
    from public.patient_allergies a
    left join public.drug_groups g on a.agent = 'g:' || g.code
    left join public.drugs d on a.agent = 'd:' || d.code and d.clinic_id = c
   where a.patient_id = pt.id;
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
