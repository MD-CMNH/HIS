-- Two everyday pages: the drug list, and a registered patient's details and
-- allergies.
--   drugs: added, edited and retired by the pharmacist (never deleted; the code
--     cannot change because allergies and interactions refer to it)
--   patients: name, phone, rights, address and emergency contact; old names kept
--   allergies: added at any time, also as free text; taken out only with a
--     reason, and every change is kept in patient_allergy_log

-- ---------------------------------------------------------------------
-- Drug groups and drugs
-- ---------------------------------------------------------------------
-- dup_check: warn when two drugs of the group are on one prescription. Off for
-- groups that are often combined or that say nothing about the ingredient.
alter table public.drug_groups add column dup_check boolean not null default true;
insert into public.drug_groups (code, name, dup_check) values
 ('anticonvulsant','ยากันชัก',false),('antiparkinson','ยาพาร์กินสัน',false),('antidementia','ยาสมองเสื่อม',true),
 ('triptan','ยาไมเกรน (Triptan)',true),('ergot','ยาไมเกรน (Ergot)',true),('ssri','ยาต้านซึมเศร้า (SSRI / SNRI)',true),
 ('tca','ยาต้านซึมเศร้า (TCA)',true),('benzodiazepine','ยาคลายกังวล / นอนหลับ (Benzodiazepine)',true),
 ('antipsychotic','ยาต้านโรคจิต',true),('opioid','ยาแก้ปวดกลุ่ม Opioid',true),('muscle_relaxant','ยาคลายกล้ามเนื้อ',true),
 ('gabapentinoid','ยาปวดปลายประสาท (Gabapentinoid)',true),('antivertigo','ยาแก้เวียนศีรษะ',true),('antiemetic','ยาแก้คลื่นไส้อาเจียน',true),
 ('antiplatelet','ยาต้านเกล็ดเลือด',false),('acei','ยาลดความดัน (ACEI)',true),('arb','ยาลดความดัน (ARB)',true),
 ('betablocker','ยาลดความดัน (Beta-blocker)',true),('diuretic','ยาขับปัสสาวะ',false),('corticosteroid','ยาสเตียรอยด์',true),
 ('vitamin','วิตามิน / แร่ธาตุ',false),('topical','ยาใช้ภายนอก',false),('other','ยาอื่น ๆ (ไม่จัดกลุ่ม)',false);

alter table public.drugs add column active boolean not null default true;
alter table public.drugs
  add constraint drugs_code_check check (code ~ '^[A-Za-z0-9_]{1,20}$'),
  add constraint drugs_name_check check (length(trim(name)) between 1 and 120),
  add constraint drugs_unit_check check (length(trim(unit)) between 1 and 20);
create unique index drugs_name_key on public.drugs (clinic_id, lower(trim(name)));
create unique index drugs_barcode_key on public.drugs (clinic_id, barcode) where barcode is not null;

create function private.drugs_keep_code() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.code <> old.code then raise exception 'เปลี่ยนรหัสยาไม่ได้ เพราะประวัติแพ้ยาอ้างถึงรหัสนี้ ให้เลิกใช้แล้วเพิ่มรายการใหม่'; end if;
  return new;
end $$;
create trigger drugs_keep_code before update of code on public.drugs for each row execute function private.drugs_keep_code();

-- ---------------------------------------------------------------------
-- Patient details
-- ---------------------------------------------------------------------
alter table public.patients
  add column address          text check (length(address) <= 300),
  add column contact_name     text check (length(contact_name) <= 120),
  add column contact_relation text check (length(contact_relation) <= 60),
  add column contact_phone    text check (length(contact_phone) <= 40);

alter table public.patient_id_history add column full_name text; -- null: saved before names were kept
create or replace function private.keep_old_id() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.patient_id_history (clinic_id, patient_id, full_name, id_type, cid, passport_no, passport_country, no_id_reason, dob, dob_year_only, changed_by)
  values (old.clinic_id, old.id, old.full_name, old.id_type, old.cid, old.passport_no, old.passport_country, old.no_id_reason, old.dob, old.dob_year_only,
          coalesce(private.my_name(), current_user));
  return null;
end $$;
drop trigger patients_keep_old_id on public.patients;
create trigger patients_keep_old_id after update on public.patients for each row
  when ((old.full_name, old.id_type, old.cid, old.passport_no, old.passport_country, old.no_id_reason, old.dob, old.dob_year_only)
        is distinct from (new.full_name, new.id_type, new.cid, new.passport_no, new.passport_country, new.no_id_reason, new.dob, new.dob_year_only))
  execute function private.keep_old_id();

create function public.update_patient(
  p_patient uuid, p_full_name text, p_sex text, p_phone text, p_rights text,
  p_address text, p_contact_name text, p_contact_relation text, p_contact_phone text)
returns public.patients
language plpgsql set search_path = '' as $$
declare p public.patients;
begin
  if not private.has_role('reception','nurse','doctor') then raise exception 'ไม่มีสิทธิ์แก้ข้อมูลผู้ป่วย'; end if;
  if coalesce(trim(p_full_name), '') = '' then raise exception 'ต้องกรอกชื่อ-สกุล'; end if;
  update public.patients set full_name = trim(p_full_name), sex = p_sex, phone = nullif(trim(p_phone), ''), rights = p_rights,
    address = nullif(trim(p_address), ''), contact_name = nullif(trim(p_contact_name), ''),
    contact_relation = nullif(trim(p_contact_relation), ''), contact_phone = nullif(trim(p_contact_phone), '')
   where id = p_patient returning * into p;
  if p.id is null then raise exception 'ไม่พบผู้ป่วย'; end if;
  return p;
end $$;

-- ---------------------------------------------------------------------
-- Allergies. agent: g:<group>, d:<drug code> or t:<free text>
-- ---------------------------------------------------------------------
alter table public.patient_allergies drop constraint patient_allergies_agent_check;
alter table public.patient_allergies add constraint patient_allergies_agent_check
  check (agent ~ '^[gd]:[A-Za-z0-9_]+$' or (agent like 't:%' and length(trim(substr(agent, 3))) between 1 and 100));

create table public.patient_allergy_log (
  id         bigint generated always as identity primary key,
  clinic_id  uuid not null references public.clinics(id),
  patient_id uuid not null references public.patients(id),
  action     text not null check (action in ('add','remove','none')),  -- none: asked again, no allergy
  agent      text,
  reaction   text,
  reason     text,
  by_name    text,
  at         timestamptz not null default now()
);
create index patient_allergy_log_patient_idx on public.patient_allergy_log (patient_id, at desc);
create index patient_allergy_log_clinic_idx on public.patient_allergy_log (clinic_id);
alter table public.patient_allergy_log enable row level security;
revoke all on public.patient_allergy_log from public, anon, authenticated;
grant select on public.patient_allergy_log to authenticated;
create policy "care staff read allergy changes" on public.patient_allergy_log for select to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.has_role('reception','nurse','doctor','pharmacist')));

-- a new row always wins over an earlier "no allergy"
create function private.allergy_added() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.patients set allergy_status = 'yes' where id = new.patient_id and allergy_status <> 'yes';
  insert into public.patient_allergy_log (clinic_id, patient_id, action, agent, reaction, by_name)
  values (new.clinic_id, new.patient_id, 'add', new.agent, new.reaction, coalesce(private.my_name(), current_user));
  return null;
end $$;
create trigger patient_allergies_added after insert on public.patient_allergies for each row execute function private.allergy_added();

create function private.allergy_status_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.patient_allergies where patient_id = new.id) then
    raise exception 'ผู้ป่วยมีรายการแพ้ยาอยู่ ต้องนำรายการออกก่อน';
  end if;
  return new;
end $$;
create trigger patients_allergy_status before update of allergy_status on public.patients for each row
  when (new.allergy_status = 'none' and old.allergy_status <> 'none') execute function private.allergy_status_guard();

-- Returns drugs already prescribed and not yet handed out that this allergy hits
create function private.add_allergy(p_patient uuid, p_agent text, p_reaction text) returns text
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.need_role('ไม่มีสิทธิ์บันทึกประวัติแพ้ยา', 'reception', 'nurse', 'doctor', 'pharmacist');
        ag text := trim(p_agent); hit text;
begin
  perform 1 from public.patients where id = p_patient and clinic_id = c for update;
  if not found then raise exception 'ไม่พบผู้ป่วย'; end if;
  if coalesce(trim(p_reaction), '') = '' then raise exception 'ต้องระบุอาการที่แพ้'; end if;
  if ag like 't:%' then ag := 't:' || trim(substr(ag, 3)); end if;
  if not coalesce(case left(ag, 2)
       when 'g:' then ag <> 'g:other' and exists (select 1 from public.drug_groups where code = substr(ag, 3))
       when 'd:' then exists (select 1 from public.drugs where code = substr(ag, 3) and clinic_id = c)
       when 't:' then length(ag) between 3 and 102 end, false) then raise exception 'เลือกยาหรือกลุ่มยาที่แพ้'; end if;
  if exists (select 1 from public.patient_allergies where patient_id = p_patient and lower(agent) = lower(ag)) then
    raise exception 'มีรายการแพ้นี้อยู่แล้ว ถ้าจะแก้อาการ ให้นำรายการเดิมออกแล้วเพิ่มใหม่';
  end if;
  insert into public.patient_allergies (clinic_id, patient_id, agent, reaction) values (c, p_patient, ag, trim(p_reaction));
  select string_agg(distinct d.name || ' (คิว ' || v.queue_no || ')', ', ') into hit
    from public.visits v join public.prescriptions r on r.visit_id = v.id join public.drugs d on d.id = r.drug_id
   where v.patient_id = p_patient and v.status not in ('done','cancelled') and ag in ('g:' || d.grp, 'd:' || d.code)
     and r.qty > coalesce((select sum(x.qty) from public.dispensed x where x.prescription_id = r.id), 0);
  return hit;
end $$;

create function private.remove_allergy(p_id bigint, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.need_role('นำรายการแพ้ยาออกได้เฉพาะพยาบาล แพทย์ และเภสัชกร', 'nurse', 'doctor', 'pharmacist');
        a public.patient_allergies;
begin
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'ต้องระบุเหตุผลที่นำรายการออก'; end if;
  delete from public.patient_allergies where id = p_id and clinic_id = c returning * into a;
  if a.id is null then raise exception 'ไม่พบรายการนี้'; end if;
  -- the patient stays 'yes' (unknown drug) until someone confirms "no allergy"
  insert into public.patient_allergy_log (clinic_id, patient_id, action, agent, reaction, reason, by_name)
  values (c, a.patient_id, 'remove', a.agent, a.reaction, trim(p_reason), private.my_name());
end $$;

create function private.confirm_no_allergy(p_patient uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.need_role('ยืนยันว่าไม่แพ้ยาได้เฉพาะพยาบาล แพทย์ และเภสัชกร', 'nurse', 'doctor', 'pharmacist');
begin
  update public.patients set allergy_status = 'none' where id = p_patient and clinic_id = c;
  if not found then raise exception 'ไม่พบผู้ป่วย'; end if;
  insert into public.patient_allergy_log (clinic_id, patient_id, action, by_name) values (c, p_patient, 'none', private.my_name());
end $$;

create function public.add_allergy(p_patient uuid, p_agent text, p_reaction text) returns text
language sql set search_path = '' as $$ select private.add_allergy(p_patient, p_agent, p_reaction) $$;
create function public.remove_allergy(p_id bigint, p_reason text) returns void
language sql set search_path = '' as $$ select private.remove_allergy(p_id, p_reason) $$;
create function public.confirm_no_allergy(p_patient uuid) returns void
language sql set search_path = '' as $$ select private.confirm_no_allergy(p_patient) $$;

-- Last gate: an allergy recorded after the prescription stops the hand-over
create function private.dispense_allergy_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare m text;
begin
  select format('%s: ผู้ป่วยแพ้ (%s)', d.name, a.reaction) into m
    from public.prescriptions r join public.visits v on v.id = r.visit_id join public.drugs d on d.id = r.drug_id
    join public.patient_allergies a on a.patient_id = v.patient_id and a.agent in ('g:' || d.grp, 'd:' || d.code)
   where r.id = new.prescription_id limit 1;
  if m is not null then raise exception 'ห้ามจ่าย % ให้การเงินยกเลิกใบเสร็จและส่งกลับแพทย์เปลี่ยนยา', m; end if;
  return new;
end $$;
create trigger dispensed_allergy before insert on public.dispensed for each row execute function private.dispense_allergy_guard();

-- Referral letter: print free text without its prefix
do $$
declare f text := pg_get_functiondef('private.issue_referral(jsonb)'::regprocedure);
begin
  if position('coalesce(d.name, a.agent)' in f) = 0 then raise exception 'unexpected function text'; end if;
  execute replace(f, 'coalesce(d.name, a.agent)', 'coalesce(d.name, regexp_replace(a.agent, ''^t:'', ''''))');
end $$;

-- ---------------------------------------------------------------------
-- Drug alerts: as before, plus retired drugs, free-text allergies, dup_check
-- ---------------------------------------------------------------------
create or replace function public.check_rx(p_visit uuid, p_drug bigint, p_qty int default 0, p_ignore_rx bigint default null)
returns table (level text, message text)
language plpgsql stable set search_path = '' as $$
#variable_conflict use_column
declare
  v public.visits; p public.patients; d public.drugs; a record; o record; x record;
  stock int; aname text;
begin
  select * into v from public.visits where id = p_visit;
  select * into p from public.patients where id = v.patient_id;
  select * into d from public.drugs where id = p_drug;
  if v.id is null or d.id is null then raise exception 'ไม่พบ visit หรือยา'; end if;

  if not d.active then
    level := 'hard'; message := 'ยานี้เลิกใช้แล้ว เลือกยาอื่น'; return next;
  end if;

  for a in select * from public.patient_allergies where patient_id = p.id loop
    if a.agent like 't:%' then -- typed by hand: cannot be matched to a drug, so always show it
      level := 'info'; message := format('ผู้ป่วยแพ้ %s (%s) ระบบตรวจกับยานี้ให้ไม่ได้ แพทย์ต้องพิจารณาเอง', substr(a.agent, 3), a.reaction); return next;
      continue;
    end if;
    aname := coalesce((select name from public.drug_groups where code = substr(a.agent, 3)),
                      (select name from public.drugs where code = substr(a.agent, 3) and clinic_id = d.clinic_id),
                      a.agent);
    if a.agent = 'g:' || d.grp or a.agent = 'd:' || d.code then
      level := 'hard'; message := format('ผู้ป่วยแพ้ %s (%s)', aname, a.reaction); return next;
    elsif a.agent like 'g:%' and exists (select 1 from public.cross_reactivity c
                                         where c.from_group = substr(a.agent, 3) and c.to_group = d.grp) then
      level := 'soft'; message := format('อาจแพ้ข้ามกลุ่ม: ผู้ป่วยแพ้ %s (%s)', aname, a.reaction); return next;
    end if;
  end loop;

  if exists (select 1 from public.prescriptions r where r.visit_id = v.id and r.drug_id = d.id and r.id is distinct from p_ignore_rx) then
    level := 'hard'; message := 'มียานี้ในใบสั่งยาแล้ว'; return next;
  elsif exists (select 1 from public.prescriptions r join public.drugs rd on rd.id = r.drug_id
                where r.visit_id = v.id and rd.grp = d.grp and r.id is distinct from p_ignore_rx)
        and (select dup_check from public.drug_groups where code = d.grp) then
    level := 'soft'; message := format('ซ้ำซ้อน: มียากลุ่ม %s ในใบสั่งแล้ว', (select name from public.drug_groups where code = d.grp)); return next;
  end if;

  for o in
    select od.*, false as chronic from public.prescriptions r join public.drugs od on od.id = r.drug_id
      where r.visit_id = v.id and r.id is distinct from p_ignore_rx
    union all
    select od.*, true from public.patient_meds m join public.drugs od on od.id = m.drug_id where m.patient_id = p.id
  loop
    for x in select * from public.drug_interactions i
             where ((i.a_tag in ('g:' || d.grp, 'd:' || d.code)) and (i.b_tag in ('g:' || o.grp, 'd:' || o.code)))
                or ((i.b_tag in ('g:' || d.grp, 'd:' || d.code)) and (i.a_tag in ('g:' || o.grp, 'd:' || o.code)))
    loop
      level := 'soft'; message := 'ยาตีกัน: ' || x.message || case when o.chronic then ' (ยาประจำของผู้ป่วย)' else '' end; return next;
    end loop;
  end loop;

  if exists (select 1 from public.patient_meds m where m.patient_id = p.id and m.drug_id = d.id) then
    level := 'info'; message := 'ผู้ป่วยมียานี้ใช้ประจำอยู่แล้ว (สั่งต่อเนื่อง)'; return next;
  end if;
  if extract(year from age(private.today(), p.dob)) >= 65 and d.grp = 'nsaid' then
    level := 'info'; message := 'ผู้สูงอายุ: ระวังผลต่อไตและกระเพาะ ใช้ขนาดต่ำสุดในระยะสั้น'; return next;
  end if;

  select coalesce(sum(l.qty), 0) into stock from public.drug_lots l where l.drug_id = d.id and l.exp >= private.today();
  if stock < p_qty then
    level := 'soft'; message := format('สต๊อกไม่พอ (คงเหลือ %s %s)', stock, d.unit); return next;
  end if;
end $$;

revoke all on function private.drugs_keep_code(), private.allergy_added(), private.allergy_status_guard(), private.dispense_allergy_guard() from public;
do $$
declare f text;
begin
  foreach f in array array[
    'private.add_allergy(uuid,text,text)','private.remove_allergy(bigint,text)','private.confirm_no_allergy(uuid)',
    'public.add_allergy(uuid,text,text)','public.remove_allergy(bigint,text)','public.confirm_no_allergy(uuid)',
    'public.update_patient(uuid,text,text,text,text,text,text,text,text)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
