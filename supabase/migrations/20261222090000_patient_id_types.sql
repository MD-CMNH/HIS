-- Identity documents. HN is the patient's identity; an ID document is one of
--   thai      Thai national ID (13 digits, checksum enforced)
--   pink      ID starting with 0 / pink card (13 digits; when the checksum does
--             not match, staff must confirm they read it from the card)
--   passport  passport number + issuing country
--   none      no document, with a reason; no made-up number is ever stored
-- Also: birth year only, a likely-duplicate check before a new HN is issued,
-- documents added later with a history of the old ones, kiosk check-in by HN.

alter table public.patients
  add column id_type text not null default 'thai' constraint patients_id_type_check check (id_type in ('thai','pink','passport','none')),
  add column id_confirmed boolean not null default false,
  add column passport_no text,
  add column passport_country text,
  add column no_id_reason text,
  add column dob_year_only boolean not null default false;
alter table public.patients alter column cid drop not null;
alter table public.patients drop constraint patients_cid_check;
alter table public.patients
  add constraint patients_cid_check check (
    case id_type
      when 'thai' then cid is not null and private.cid_ok(cid)
      when 'pink' then cid is not null and cid ~ '^\d{13}$'
                       and (private.cid_ok(cid) or (id_confirmed and cid ~ '^[067]'))
      else cid is null end),
  add constraint patients_passport_check check (
    case when id_type = 'passport'
      then passport_no is not null and passport_no ~ '^[A-Z0-9]{5,20}$'
           and passport_country is not null and passport_country ~ '^[A-Z]{2}$'
      else passport_no is null and passport_country is null end),
  add constraint patients_no_id_reason_check check (
    case when id_type = 'none'
      then no_id_reason is not null and no_id_reason in ('forgot','lost','child','stateless','emergency','other')
      else no_id_reason is null end),
  -- only the year is known: stored as 1 January
  add constraint patients_dob_year_only_check check (not dob_year_only or (extract(month from dob) = 1 and extract(day from dob) = 1));
create unique index patients_passport_key on public.patients (clinic_id, passport_country, passport_no) where passport_no is not null;
create index patients_clinic_dob_idx on public.patients (clinic_id, dob);

-- ---------------------------------------------------------------------
-- Old documents are kept when one is replaced (audit_log holds column
-- names only). Written by trigger, never by clients.
-- ---------------------------------------------------------------------
create table public.patient_id_history (
  id               bigint generated always as identity primary key,
  clinic_id        uuid not null references public.clinics(id),
  patient_id       uuid not null references public.patients(id),
  id_type          text not null,
  cid              text,
  passport_no      text,
  passport_country text,
  no_id_reason     text,
  dob              date not null,
  dob_year_only    boolean not null,
  changed_by       text,
  changed_at       timestamptz not null default now()
);
create index patient_id_history_patient_idx on public.patient_id_history (patient_id, changed_at desc);
create index patient_id_history_clinic_idx on public.patient_id_history (clinic_id);
alter table public.patient_id_history enable row level security;
revoke all on public.patient_id_history from public, anon, authenticated;
grant select on public.patient_id_history to authenticated;
create policy "front staff read old documents" on public.patient_id_history for select to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.has_role('admin','reception','nurse','doctor')));

create function private.keep_old_id() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.patient_id_history (clinic_id, patient_id, id_type, cid, passport_no, passport_country, no_id_reason, dob, dob_year_only, changed_by)
  values (old.clinic_id, old.id, old.id_type, old.cid, old.passport_no, old.passport_country, old.no_id_reason, old.dob, old.dob_year_only,
          coalesce(private.my_name(), current_user));
  return null;
end $$;
create trigger patients_keep_old_id after update on public.patients for each row
  when ((old.id_type, old.cid, old.passport_no, old.passport_country, old.no_id_reason, old.dob, old.dob_year_only)
        is distinct from (new.id_type, new.cid, new.passport_no, new.passport_country, new.no_id_reason, new.dob, new.dob_year_only))
  execute function private.keep_old_id();

-- ---------------------------------------------------------------------
-- Likely duplicates: similar name AND same birthday or same phone
-- ---------------------------------------------------------------------
create function private.name_key(t text) returns text
language sql immutable set search_path = '' as $$
  select trim(regexp_replace(regexp_replace(lower(trim(coalesce(t, ''))),
    '^(นางสาว|น\.\s*ส\.|นส\.|นาย|นาง|เด็กชาย|เด็กหญิง|ด\.\s*ช\.|ด\.\s*ญ\.|mrs\.?\s|mr\.?\s|miss\s|ms\.?\s)\s*', ''), '[\s.\-]+', ' ', 'g'))
$$;
-- share of letter pairs in common, 0..1
create function private.name_sim(a text, b text) returns numeric
language sql immutable set search_path = '' as $$
  with x as (select distinct substr(a, i, 2) g from generate_series(1, greatest(length(a) - 1, 1)) i),
       y as (select distinct substr(b, i, 2) g from generate_series(1, greatest(length(b) - 1, 1)) i)
  select case when a = '' or b = '' then 0
    else 2.0 * (select count(*) from x join y using (g)) / ((select count(*) from x) + (select count(*) from y)) end
$$;

create function public.patient_duplicates(p_full_name text, p_dob date, p_dob_year_only boolean default false, p_phone text default null)
returns setof public.patients
language sql stable set search_path = '' as $$
  with q as (select private.name_key(p_full_name) k, regexp_replace(coalesce(p_phone, ''), '\D', '', 'g') ph),
  c as (
    select p.id, private.name_key(p.full_name) k,
           (p.dob = p_dob or ((p.dob_year_only or p_dob_year_only) and extract(year from p.dob) = extract(year from p_dob))) same_dob,
           (length(q.ph) >= 9 and regexp_replace(coalesce(p.phone, ''), '\D', '', 'g') = q.ph) same_phone
      from public.patients p, q
     where p.clinic_id = (select private.my_clinic()))
  select p.* from c join public.patients p on p.id = c.id, q
   where (c.same_dob and (private.name_sim(split_part(c.k, ' ', 1), split_part(q.k, ' ', 1)) >= 0.5
                          or private.name_sim(replace(c.k, ' ', ''), replace(q.k, ' ', '')) >= 0.6))
      or (c.same_phone and private.name_sim(split_part(c.k, ' ', 1), split_part(q.k, ' ', 1)) >= 0.6)
   order by p.hn limit 10
$$;

-- ---------------------------------------------------------------------
-- Register (new arguments at the end; old callers keep working)
-- ---------------------------------------------------------------------
drop function public.register_patient(text, text, date, text, text, text, text, jsonb, text, boolean);
create function public.register_patient(
  p_cid text, p_full_name text, p_dob date, p_sex text, p_phone text, p_rights text,
  p_allergy_status text, p_allergies jsonb default '[]', p_line_name text default null, p_line_proxy boolean default false,
  p_id_type text default 'thai', p_id_confirmed boolean default false, p_passport_no text default null,
  p_passport_country text default null, p_no_id_reason text default null, p_dob_year_only boolean default false,
  p_not_duplicate boolean default false)
returns public.patients
language plpgsql set search_path = '' as $$
declare p public.patients; a jsonb;
begin
  if not private.has_role('reception','nurse','doctor') then raise exception 'ไม่มีสิทธิ์ลงทะเบียนผู้ป่วย'; end if;
  if p_allergy_status = 'yes' and jsonb_array_length(coalesce(p_allergies, '[]')) = 0 then
    raise exception 'ระบุว่ามีประวัติแพ้ยา ต้องใส่รายการยาที่แพ้อย่างน้อย 1 รายการ';
  end if;
  insert into public.patients (cid, full_name, dob, sex, phone, rights, allergy_status, line_name, line_proxy,
                               id_type, id_confirmed, passport_no, passport_country, no_id_reason, dob_year_only)
  select nullif(p_cid, ''), trim(p_full_name), p_dob, p_sex, p_phone, p_rights, p_allergy_status, nullif(trim(p_line_name), ''), p_line_proxy,
         p_id_type, p_id_type = 'pink' and p_id_confirmed, nullif(upper(regexp_replace(p_passport_no, '[\s-]', '', 'g')), ''),
         nullif(upper(p_passport_country), ''), nullif(p_no_id_reason, ''), p_dob_year_only
   where p_not_duplicate or not exists (select 1 from public.patient_duplicates(p_full_name, p_dob, p_dob_year_only, p_phone))
  returning * into p;
  if p.id is null then raise exception 'DUPLICATE: อาจมีผู้ป่วยคนนี้ในระบบแล้ว (ชื่อคล้ายกัน และวันเกิดหรือเบอร์โทรตรงกัน) ตรวจสอบก่อนออก HN ใหม่'; end if;
  if p_allergy_status = 'yes' then
    for a in select * from jsonb_array_elements(p_allergies) loop
      insert into public.patient_allergies (patient_id, agent, reaction) values (p.id, a ->> 'agent', a ->> 'reaction');
    end loop;
  end if;
  return p;
end $$;

-- Add or replace the document of a registered patient (same HN)
create function public.set_patient_id_doc(
  p_patient uuid, p_id_type text, p_cid text default null, p_id_confirmed boolean default false,
  p_passport_no text default null, p_passport_country text default null, p_no_id_reason text default null,
  p_dob date default null, p_dob_year_only boolean default false)
returns public.patients
language plpgsql set search_path = '' as $$
declare p public.patients;
begin
  if not private.has_role('reception','nurse','doctor') then raise exception 'ไม่มีสิทธิ์แก้เอกสารผู้ป่วย'; end if;
  update public.patients set
    id_type = p_id_type, cid = nullif(p_cid, ''), id_confirmed = (p_id_type = 'pink' and p_id_confirmed),
    passport_no = nullif(upper(regexp_replace(p_passport_no, '[\s-]', '', 'g')), ''),
    passport_country = nullif(upper(p_passport_country), ''), no_id_reason = nullif(p_no_id_reason, ''),
    dob = coalesce(p_dob, dob), dob_year_only = case when p_dob is null then dob_year_only else p_dob_year_only end
   where id = p_patient returning * into p;
  if p.id is null then raise exception 'ไม่พบผู้ป่วย'; end if;
  return p;
end $$;

-- ---------------------------------------------------------------------
-- Kiosk: p_cid may also be an HN (up to 8 digits); birth year in B.E. or C.E.
-- ---------------------------------------------------------------------
create or replace function private.kiosk_checkin(p_cid text, p_birth_year_be int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.kiosk_clinic(); me uuid := (select auth.uid());
        p public.patients; v public.visits; ap public.appointments;
        p_hn text; yr int := case when p_birth_year_be between 1900 and 2100 then p_birth_year_be + 543 else p_birth_year_be end;
        d date := private.today(); n int; ahead int; misses int; existing boolean := false;
begin
  if c is null then raise exception 'อุปกรณ์นี้ไม่มีสิทธิ์ออกคิว'; end if;

  select count(*) into misses from private.kiosk_attempts
   where user_id = me and not ok and at > now() - interval '5 minutes';
  if misses >= 8 then
    return jsonb_build_object('ok', false, 'reason', 'locked');
  end if;

  p_cid := regexp_replace(coalesce(p_cid, ''), '\D', '', 'g');
  if p_cid ~ '^\d{1,8}$' then
    p_hn := lpad(p_cid, 6, '0');
  elsif not (private.cid_ok(p_cid) or p_cid ~ '^[067]\d{12}$') then
    insert into private.kiosk_attempts (user_id, ok) values (me, false);
    return jsonb_build_object('ok', false, 'reason', 'bad_cid');
  end if;

  select * into p from public.patients
   where clinic_id = c and case when p_hn is not null then hn = p_hn else cid = p_cid end
     and extract(year from dob)::int + 543 = yr;
  if p.id is null then
    insert into private.kiosk_attempts (user_id, ok) values (me, false);
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  insert into private.kiosk_attempts (user_id, ok) values (me, true);

  select * into v from public.visits
   where patient_id = p.id and visit_date = d and status not in ('done', 'cancelled');
  if v.id is not null then
    existing := true;
  else
    select * into ap from public.appointments
     where patient_id = p.id and appt_date = d and status = 'booked' for update;

    insert into public.queue_counters as q (clinic_id, day, channel, n) values (c, d, 'K', 1)
    on conflict (clinic_id, day, channel) do update set n = q.n + 1
    returning q.n into n;

    insert into public.visits (clinic_id, patient_id, visit_date, vn, queue_no, channel, appointment_id)
    values (c, p.id, d, 'V' || to_char(d, 'YYMMDD') || '-' || lpad(nextval('public.visit_seq')::text, 5, '0'),
            'K' || lpad(n::text, 3, '0'), 'K', ap.id)
    returning * into v;

    if ap.id is not null then
      update public.appointments set status = 'checked', visit_id = v.id where id = ap.id;
    end if;
  end if;

  select count(*) into ahead from public.visits
   where clinic_id = c and visit_date = d and status = v.status and id <> v.id
     and status_at < v.status_at;

  if not existing and p.line_name is not null then
    insert into public.line_messages (clinic_id, patient_id, body)
    values (c, p.id, format('%sได้คิว %s จากตู้ kiosk มีผู้ป่วยก่อนหน้า %s คน',
                            case when ap.id is not null then 'เช็คอินนัดแล้ว ' else '' end, v.queue_no, ahead));
  end if;

  return jsonb_build_object('ok', true, 'queue_no', v.queue_no, 'status', v.status,
    'station', private.station(v.status), 'ahead', ahead, 'existing', existing,
    'appointment', v.appointment_id is not null, 'at', to_char(private.local_now(), 'DD/MM/YYYY HH24:MI'),
    'clinic', (select name from public.clinics where id = c));
end $$;

revoke all on function private.keep_old_id(), private.name_key(text), private.name_sim(text, text) from public;
grant execute on function private.name_key(text), private.name_sim(text, text) to authenticated;
do $$
declare f text;
begin
  foreach f in array array[
    'public.patient_duplicates(text,date,boolean,text)',
    'public.register_patient(text,text,date,text,text,text,text,jsonb,text,boolean,text,boolean,text,text,text,boolean,boolean)',
    'public.set_patient_id_doc(uuid,text,text,boolean,text,text,text,date,boolean)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
