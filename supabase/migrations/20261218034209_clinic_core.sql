-- =====================================================================
-- Clinic HIS: core schema
-- Patient master, queue/visits, triage, exam, prescribing with
-- server-enforced drug alerts, FEFO dispensing, billing, stock,
-- appointments, LINE outbox, incidents, audit log.
--
-- Security model
--   * Only signed-in staff (row in public.staff) can read or write.
--     anon has no table access at all.
--   * Every row carries clinic_id; staff see only their own clinic.
--   * Who may do what is enforced in the database (RLS + triggers),
--     not only in the UI: e.g. only a doctor can prescribe, a hard-stop
--     drug alert cannot be saved, a visit cannot skip a step.
--   * Clinical rows are never hard-deleted (no DELETE policies), except
--     prescriptions/diagnoses while the doctor is still in the exam.
--   * Patient times use Asia/Bangkok.
-- =====================================================================

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create type public.staff_role   as enum ('admin','reception','nurse','doctor','pharmacist','cashier');
create type public.visit_status as enum ('triage','doctor','pharmacy','payment','done','cancelled');
create type public.queue_channel as enum ('A','K','L','T');   -- walk-in, kiosk, LINE, phone
create type public.appt_status  as enum ('booked','checked','noshow','cancelled');

-- ---------------------------------------------------------------------
-- Clinics and staff
-- ---------------------------------------------------------------------
create table public.clinics (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  consult_fee  numeric(10,2) not null default 150 check (consult_fee >= 0),
  created_at   timestamptz not null default now()
);

create table public.staff (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  clinic_id    uuid not null references public.clinics(id),
  role         public.staff_role not null,
  display_name text not null,
  active       boolean not null default true
);
create index staff_clinic_idx on public.staff(clinic_id);

-- Helpers used by policies. SECURITY DEFINER so they can read staff
-- without recursing into staff's own RLS; they live in the unexposed
-- private schema and only ever answer about the caller (auth.uid()).
create function private.my_clinic() returns uuid
language sql stable security definer set search_path = '' as $$
  select clinic_id from public.staff where user_id = (select auth.uid()) and active
$$;

create function private.my_name() returns text
language sql stable security definer set search_path = '' as $$
  select display_name from public.staff where user_id = (select auth.uid())
$$;

-- admin passes every role check
create function private.has_role(variadic r public.staff_role[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.staff
    where user_id = (select auth.uid()) and active
      and (role = any (r) or role = 'admin')
  )
$$;

create function private.today() returns date
language sql stable set search_path = '' as $$
  select (now() at time zone 'Asia/Bangkok')::date
$$;

create function private.local_now() returns timestamp
language sql stable set search_path = '' as $$
  select now() at time zone 'Asia/Bangkok'
$$;

-- Thai national ID checksum
create function private.cid_ok(c text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare s int := 0;
begin
  if c !~ '^\d{13}$' then return false; end if;
  for i in 1..12 loop s := s + substr(c, i, 1)::int * (14 - i); end loop;
  return (11 - s % 11) % 10 = substr(c, 13, 1)::int;
end $$;

-- ---------------------------------------------------------------------
-- Reference data (shared by all clinics, changed only by migrations)
-- ---------------------------------------------------------------------
create table public.icd10 (
  code text primary key,
  name text not null
);

create table public.drug_groups (
  code text primary key,
  name text not null
);

create table public.cross_reactivity (
  from_group text not null references public.drug_groups(code),
  to_group   text not null references public.drug_groups(code),
  primary key (from_group, to_group)
);
create index cross_reactivity_to_idx on public.cross_reactivity(to_group);

-- a_tag / b_tag: 'g:<group>' or 'd:<drug code>'
create table public.drug_interactions (
  id      bigint generated always as identity primary key,
  a_tag   text not null check (a_tag ~ '^[gd]:[A-Za-z0-9_]+$'),
  b_tag   text not null check (b_tag ~ '^[gd]:[A-Za-z0-9_]+$'),
  message text not null
);

-- ---------------------------------------------------------------------
-- Drugs and stock
-- ---------------------------------------------------------------------
create table public.drugs (
  id            bigint generated always as identity primary key,
  clinic_id     uuid not null default private.my_clinic() references public.clinics(id),
  code          text not null,
  name          text not null,
  unit          text not null,
  grp           text not null references public.drug_groups(code),
  price         numeric(10,2) not null check (price >= 0),
  barcode       text,
  reorder_level int not null default 30 check (reorder_level >= 0),
  unique (clinic_id, code)
);
create index drugs_grp_idx on public.drugs(grp);

create table public.drug_lots (
  id         bigint generated always as identity primary key,
  clinic_id  uuid not null default private.my_clinic() references public.clinics(id),
  drug_id    bigint not null references public.drugs(id),
  lot        text not null check (length(trim(lot)) > 0),
  exp        date not null,
  qty        int  not null check (qty >= 0),
  created_at timestamptz not null default now(),
  unique (drug_id, lot, exp)
);
create index drug_lots_clinic_idx on public.drug_lots(clinic_id);

-- ---------------------------------------------------------------------
-- Patients
-- ---------------------------------------------------------------------
create sequence public.patient_hn_seq start 1;

create table public.patients (
  id             uuid primary key default gen_random_uuid(),
  clinic_id      uuid not null default private.my_clinic() references public.clinics(id),
  hn             text not null default lpad(nextval('public.patient_hn_seq')::text, 6, '0'),
  cid            text not null check (private.cid_ok(cid)),
  full_name      text not null check (length(trim(full_name)) > 0),
  dob            date not null,
  sex            text not null check (sex in ('F','M')),
  phone          text,
  rights         text not null default 'cash' check (rights in ('cash','sso','ucs','ofc')),
  -- must be answered: 'none' (asked, no allergy) or 'yes' (rows below)
  allergy_status text not null check (allergy_status in ('none','yes')),
  line_name      text,              -- who receives LINE messages (self or relative)
  line_proxy     boolean not null default false,
  created_at     timestamptz not null default now(),
  unique (clinic_id, hn),
  unique (clinic_id, cid)
);

create table public.patient_allergies (
  id         bigint generated always as identity primary key,
  clinic_id  uuid not null default private.my_clinic() references public.clinics(id),
  patient_id uuid not null references public.patients(id),
  agent      text not null check (agent ~ '^[gd]:[A-Za-z0-9_]+$'),
  reaction   text not null check (length(trim(reaction)) > 0),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index patient_allergies_patient_idx on public.patient_allergies(patient_id);

create table public.patient_meds (
  patient_id uuid   not null references public.patients(id),
  drug_id    bigint not null references public.drugs(id),
  clinic_id  uuid   not null default private.my_clinic() references public.clinics(id),
  primary key (patient_id, drug_id)
);
create index patient_meds_drug_idx on public.patient_meds(drug_id);

-- ---------------------------------------------------------------------
-- Queue policy, appointments, visits
-- ---------------------------------------------------------------------
create table public.queue_policy (
  clinic_id  uuid primary key references public.clinics(id),
  slot_min   int  not null default 30 check (slot_min between 5 and 240),
  cap        int  not null default 3  check (cap >= 1),
  open_time  time not null default '08:00',
  close_time time not null default '20:00',
  early_min  int  not null default 60 check (early_min >= 0),
  grace_min  int  not null default 15 check (grace_min >= 0),
  near_n     int  not null default 3  check (near_n >= 1),
  check (close_time > open_time)
);

create table public.queue_counters (
  clinic_id uuid not null references public.clinics(id),
  day       date not null,
  channel   public.queue_channel not null,
  n         int  not null,
  primary key (clinic_id, day, channel)
);

create table public.appointments (
  id         uuid primary key default gen_random_uuid(),
  clinic_id  uuid not null default private.my_clinic() references public.clinics(id),
  patient_id uuid not null references public.patients(id),
  appt_date  date not null,
  appt_time  time not null,
  via        public.queue_channel not null check (via in ('L','T')),
  status     public.appt_status not null default 'booked',
  reminded   boolean not null default false,
  visit_id   uuid,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create unique index appointments_one_booked_per_day on public.appointments(patient_id, appt_date) where status = 'booked';
create index appointments_slot_idx on public.appointments(clinic_id, appt_date, appt_time);

create sequence public.visit_seq;

create table public.visits (
  id              uuid primary key default gen_random_uuid(),
  clinic_id       uuid not null references public.clinics(id),
  patient_id      uuid not null references public.patients(id),
  visit_date      date not null default private.today(),
  vn              text not null unique,
  queue_no        text not null,
  channel         public.queue_channel not null,
  status          public.visit_status not null default 'triage',
  status_at       timestamptz not null default now(),
  appointment_id  uuid references public.appointments(id),
  -- triage
  esi             smallint check (esi between 1 and 5),
  weight          numeric(5,1) check (weight > 0),
  sys             smallint check (sys between 30 and 300),
  dia             smallint check (dia between 10 and 200),
  pulse           smallint check (pulse between 10 and 300),
  temp            numeric(4,1) check (temp between 25 and 45),
  rr              smallint check (rr between 2 and 80),
  spo2            smallint check (spo2 between 30 and 100),
  chief_complaint text,
  -- exam (SOAP)
  soap_s text, soap_o text, soap_a text, soap_p text,
  -- queue display / LINE
  called_at       timestamptz,
  near_notified   public.visit_status,
  created_at      timestamptz not null default now(),
  unique (clinic_id, visit_date, queue_no)
);
create unique index visits_one_open_per_day on public.visits(patient_id, visit_date) where status not in ('done','cancelled');
create index visits_queue_idx on public.visits(clinic_id, visit_date, status);
create index visits_appointment_idx on public.visits(appointment_id);
alter table public.appointments add constraint appointments_visit_fk foreign key (visit_id) references public.visits(id);
create index appointments_visit_idx on public.appointments(visit_id);

create table public.visit_status_log (
  id        bigint generated always as identity primary key,
  clinic_id uuid not null references public.clinics(id),
  visit_id  uuid not null references public.visits(id),
  status    public.visit_status not null,
  at        timestamptz not null default now(),
  by        uuid default auth.uid()
);
create index visit_status_log_visit_idx on public.visit_status_log(visit_id);

create table public.visit_diagnoses (
  visit_id  uuid not null references public.visits(id),
  icd_code  text not null references public.icd10(code),
  clinic_id uuid not null default private.my_clinic() references public.clinics(id),
  primary key (visit_id, icd_code)
);
create index visit_diagnoses_icd_idx on public.visit_diagnoses(icd_code);

create table public.prescriptions (
  id              bigint generated always as identity primary key,
  clinic_id       uuid not null default private.my_clinic() references public.clinics(id),
  visit_id        uuid not null references public.visits(id),
  drug_id         bigint not null references public.drugs(id),
  dose            numeric(6,2) not null check (dose > 0),
  freq            text not null check (freq in ('OD','BID','TID','QID','PRN')),
  days            int  not null check (days between 1 and 365),
  meal            text not null default 'pc' check (meal in ('pc','ac','hs','any')),
  qty             int  not null check (qty > 0),
  override_reason text,
  created_by      uuid default auth.uid(),
  created_at      timestamptz not null default now()
);
create index prescriptions_visit_idx on public.prescriptions(visit_id);
create index prescriptions_drug_idx on public.prescriptions(drug_id);

create table public.dispensed (
  id              bigint generated always as identity primary key,
  clinic_id       uuid not null references public.clinics(id),
  prescription_id bigint not null references public.prescriptions(id),
  lot_id          bigint not null references public.drug_lots(id),
  qty             int not null check (qty > 0),
  by              uuid default auth.uid(),
  at              timestamptz not null default now()
);
create index dispensed_rx_idx on public.dispensed(prescription_id);
create index dispensed_lot_idx on public.dispensed(lot_id);

create table public.stock_moves (
  id        bigint generated always as identity primary key,
  clinic_id uuid not null default private.my_clinic() references public.clinics(id),
  drug_id   bigint not null references public.drugs(id),
  lot_id    bigint not null references public.drug_lots(id),
  qty       int  not null check (qty <> 0),
  kind      text not null check (kind in ('receive','dispense','adjust')),
  visit_id  uuid references public.visits(id),
  by        uuid default auth.uid(),
  at        timestamptz not null default now()
);
create index stock_moves_drug_idx on public.stock_moves(drug_id);
create index stock_moves_lot_idx on public.stock_moves(lot_id);
create index stock_moves_visit_idx on public.stock_moves(visit_id);

-- CDS log: every alert shown and what the user did with it
create table public.drug_alerts (
  id        bigint generated always as identity primary key,
  clinic_id uuid not null default private.my_clinic() references public.clinics(id),
  visit_id  uuid not null references public.visits(id),
  drug_id   bigint not null references public.drugs(id),
  level     text not null check (level in ('hard','soft','info')),
  message   text not null,
  action    text not null check (action in ('blocked','overridden','cancelled','shown')),
  reason    text,
  by        uuid default auth.uid(),
  at        timestamptz not null default now()
);
create index drug_alerts_visit_idx on public.drug_alerts(visit_id);
create index drug_alerts_drug_idx on public.drug_alerts(drug_id);

create sequence public.receipt_seq;

create table public.bills (
  id         uuid primary key default gen_random_uuid(),
  clinic_id  uuid not null references public.clinics(id),
  visit_id   uuid not null unique references public.visits(id),
  receipt_no text not null unique,
  total      numeric(12,2) not null,
  covered    numeric(12,2) not null,
  copay      numeric(12,2) not null,
  method     text not null,
  by         uuid default auth.uid(),
  at         timestamptz not null default now()
);

create table public.bill_items (
  id          bigint generated always as identity primary key,
  clinic_id   uuid not null references public.clinics(id),
  bill_id     uuid not null references public.bills(id),
  description text not null,
  qty         numeric(10,2) not null,
  unit_price  numeric(10,2) not null
);
create index bill_items_bill_idx on public.bill_items(bill_id);

-- Outbox: an Edge Function sends unsent rows through the LINE Messaging API
create table public.line_messages (
  id           bigint generated always as identity primary key,
  clinic_id    uuid not null references public.clinics(id),
  patient_id   uuid not null references public.patients(id),
  body         text not null,
  from_patient boolean not null default false,
  created_at   timestamptz not null default now(),
  sent_at      timestamptz
);
create index line_messages_patient_idx on public.line_messages(patient_id, created_at);
create index line_messages_unsent_idx on public.line_messages(created_at) where sent_at is null and not from_patient;

create table public.help_requests (
  id          bigint generated always as identity primary key,
  clinic_id   uuid not null default private.my_clinic() references public.clinics(id),
  source      text not null,
  patient_id  uuid references public.patients(id),
  created_at  timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid
);
create index help_requests_open_idx on public.help_requests(clinic_id) where resolved_at is null;
create index help_requests_patient_idx on public.help_requests(patient_id);

create table public.incidents (
  id          bigint generated always as identity primary key,
  clinic_id   uuid not null default private.my_clinic() references public.clinics(id),
  kind        text not null,
  detail      text not null check (length(trim(detail)) > 0),
  patient_id  uuid references public.patients(id),
  reported_by uuid default auth.uid(),
  at          timestamptz not null default now()
);
create index incidents_clinic_idx on public.incidents(clinic_id, at desc);
create index incidents_patient_idx on public.incidents(patient_id);

-- Append-only: no UPDATE/DELETE policy or grant
create table public.audit_log (
  id         bigint generated always as identity primary key,
  clinic_id  uuid,
  at         timestamptz not null default now(),
  user_id    uuid default auth.uid(),
  actor      text,
  action     text not null,
  table_name text,
  row_id     text,
  patient_id uuid,
  detail     jsonb
);
create index audit_log_clinic_idx on public.audit_log(clinic_id, at desc);
create index audit_log_patient_idx on public.audit_log(patient_id, at desc);

-- ---------------------------------------------------------------------
-- LINE outbox helper (called from triggers and functions below)
-- ---------------------------------------------------------------------
create function private.notify(p_patient uuid, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  -- signed-in staff may only message their own clinic's patients;
  -- background jobs (no auth.uid()) may message anyone
  insert into public.line_messages (clinic_id, patient_id, body)
  select p.clinic_id, p.id, p_body from public.patients p
  where p.id = p_patient and p.line_name is not null
    and ((select auth.uid()) is null or p.clinic_id = private.my_clinic());
end $$;

create function private.station(s public.visit_status) returns text
language sql immutable set search_path = '' as $$
  select case s when 'triage' then 'จุดซักประวัติ' when 'doctor' then 'ห้องตรวจ'
                when 'pharmacy' then 'ห้องยา' when 'payment' then 'จุดการเงิน' else '' end
$$;

-- ---------------------------------------------------------------------
-- Audit trigger: who changed which row (column names only, no PHI copy)
-- ---------------------------------------------------------------------
create function private.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r jsonb; o jsonb; changed text[];
begin
  r := to_jsonb(coalesce(new, old));
  if tg_op = 'UPDATE' then
    o := to_jsonb(old);
    select array_agg(k) into changed from jsonb_object_keys(r) k where r -> k is distinct from o -> k;
  end if;
  insert into public.audit_log (clinic_id, actor, action, table_name, row_id, patient_id, detail)
  values (
    (r ->> 'clinic_id')::uuid,
    coalesce(private.my_name(), current_user),
    lower(tg_op),
    tg_table_name,
    coalesce(r ->> 'id', r ->> 'visit_id'),
    coalesce((r ->> 'patient_id')::uuid, case when tg_table_name = 'patients' then (r ->> 'id')::uuid end),
    case when changed is not null then jsonb_build_object('changed', changed) end
  );
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['patients','patient_allergies','patient_meds','visits','visit_diagnoses',
    'prescriptions','dispensed','drug_lots','bills','appointments','incidents','staff','queue_policy','drugs']
  loop
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$I
                    for each row execute function private.audit_row()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Drug alert engine (CDS). Used by the UI before saving, and by the
-- prescriptions trigger so the rule cannot be bypassed.
--   hard: cannot be saved at all
--   soft: can be saved only with override_reason
--   info: shown, never blocks
-- ---------------------------------------------------------------------
create function public.check_rx(p_visit uuid, p_drug bigint, p_qty int default 0, p_ignore_rx bigint default null)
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

  for a in select * from public.patient_allergies where patient_id = p.id loop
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
                where r.visit_id = v.id and rd.grp = d.grp and r.id is distinct from p_ignore_rx) then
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

create function private.rx_guard() returns trigger
language plpgsql set search_path = '' as $$
declare st public.visit_status; hard text; soft text;
begin
  select status into st from public.visits where id = coalesce(new.visit_id, old.visit_id);
  if not private.has_role('doctor') then raise exception 'เฉพาะแพทย์เท่านั้นที่สั่งหรือแก้ไขใบสั่งยาได้'; end if;
  if st is distinct from 'doctor' then raise exception 'แก้ไขใบสั่งยาได้เฉพาะระหว่างการตรวจ'; end if;
  if tg_op = 'DELETE' then return old; end if;
  if tg_op = 'UPDATE' and (new.visit_id <> old.visit_id or new.drug_id <> old.drug_id) then
    raise exception 'เปลี่ยนยาหรือ visit ไม่ได้ ให้ลบแล้วสั่งใหม่';
  end if;

  select string_agg(c.message, ' / ') filter (where c.level = 'hard'),
         string_agg(c.message, ' / ') filter (where c.level = 'soft')
    into hard, soft
    from public.check_rx(new.visit_id, new.drug_id, new.qty, case when tg_op = 'UPDATE' then old.id end) c;
  if hard is not null then
    raise exception using errcode = 'P0001', message = 'HARD_STOP: ' || hard;
  end if;
  if soft is not null and coalesce(trim(new.override_reason), '') = '' then
    raise exception using errcode = 'P0001', message = 'NEED_REASON: ' || soft;
  end if;
  new.clinic_id := (select clinic_id from public.visits where id = new.visit_id);
  return new;
end $$;

create trigger prescriptions_guard before insert or update or delete on public.prescriptions
  for each row execute function private.rx_guard();

-- ---------------------------------------------------------------------
-- Visit state machine: allowed transitions per role + preconditions
-- ---------------------------------------------------------------------
create function private.visits_guard() returns trigger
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
    if new.status = 'done' and not exists (select 1 from public.bills where visit_id = new.id) then
      raise exception 'ยังไม่ได้ออกใบเสร็จ';
    end if;
    new.status_at := now();
    new.called_at := null;
  end if;
  return new;
end $$;

create trigger visits_guard before update on public.visits
  for each row execute function private.visits_guard();

create function private.visits_after() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.visit_status_log (clinic_id, visit_id, status) values (new.clinic_id, new.id, new.status);
  end if;
  if tg_op = 'UPDATE' and new.status is distinct from old.status then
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

create trigger visits_after after insert or update on public.visits
  for each row execute function private.visits_after();

create function private.diagnosis_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not private.has_role('doctor') then raise exception 'ลงรหัสวินิจฉัยได้เฉพาะแพทย์'; end if;
  if (select status from public.visits where id = coalesce(new.visit_id, old.visit_id)) is distinct from 'doctor' then
    raise exception 'แก้ไขการวินิจฉัยได้เฉพาะระหว่างการตรวจ';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  new.clinic_id := (select clinic_id from public.visits where id = new.visit_id);
  return new;
end $$;

create trigger visit_diagnoses_guard before insert or delete on public.visit_diagnoses
  for each row execute function private.diagnosis_guard();

-- ---------------------------------------------------------------------
-- Appointments: slot must exist in policy, not be past, not be full
-- ---------------------------------------------------------------------
create function private.appointments_guard() returns trigger
language plpgsql set search_path = '' as $$
declare pol public.queue_policy; used int; mins int;
begin
  if tg_op = 'UPDATE' then
    if (new.patient_id, new.appt_date, new.appt_time, new.clinic_id) is distinct from (old.patient_id, old.appt_date, old.appt_time, old.clinic_id) then
      raise exception 'เปลี่ยนเวลานัดไม่ได้ ให้ยกเลิกแล้วจองใหม่';
    end if;
    if new.status = 'cancelled' and old.status = 'booked' then
      perform private.notify(new.patient_id, format('ยกเลิกนัด %s %s น. แล้ว คิวนี้ถูกคืนให้ผู้ป่วยรายอื่น',
        to_char(new.appt_date, 'DD/MM/YYYY'), to_char(new.appt_time, 'HH24:MI')));
    end if;
    return new;
  end if;

  new.clinic_id := (select clinic_id from public.patients where id = new.patient_id);
  select * into pol from public.queue_policy where clinic_id = new.clinic_id;
  if pol.clinic_id is null then raise exception 'ยังไม่ได้ตั้งนโยบายคิวของคลินิก'; end if;
  mins := extract(epoch from (new.appt_time - pol.open_time))::int / 60;
  if new.appt_time < pol.open_time or new.appt_time >= pol.close_time or mins % pol.slot_min <> 0 then
    raise exception 'เวลานัดไม่ตรงกับรอบที่เปิดรับ';
  end if;
  if new.appt_date + new.appt_time < private.local_now() then
    raise exception 'รอบนี้ผ่านไปแล้ว';
  end if;
  -- serialize bookings of the same slot so capacity holds under concurrency
  perform pg_advisory_xact_lock(hashtext(new.clinic_id::text || new.appt_date::text || new.appt_time::text));
  select count(*) into used from public.appointments
   where clinic_id = new.clinic_id and appt_date = new.appt_date and appt_time = new.appt_time
     and status in ('booked','checked');
  if used >= pol.cap then raise exception 'รอบนี้เต็มแล้ว'; end if;

  perform private.notify(new.patient_id, format(
    'จองคิวสำเร็จ %s เวลา %s น. เช็คอินผ่าน LINE หรือเสียบบัตรที่ kiosk ได้ตั้งแต่ %s นาทีก่อนเวลานัด ถ้าเลยเวลานัดเกิน %s นาที ระบบจะคืนคิว',
    to_char(new.appt_date, 'DD/MM/YYYY'), to_char(new.appt_time, 'HH24:MI'), pol.early_min, pol.grace_min));
  return new;
end $$;

create trigger appointments_guard before insert or update on public.appointments
  for each row execute function private.appointments_guard();

-- ---------------------------------------------------------------------
-- Workflow functions (SECURITY INVOKER: run with the caller's RLS)
-- ---------------------------------------------------------------------

-- Register a patient together with the mandatory allergy answer
create function public.register_patient(
  p_cid text, p_full_name text, p_dob date, p_sex text, p_phone text, p_rights text,
  p_allergy_status text, p_allergies jsonb default '[]', p_line_name text default null, p_line_proxy boolean default false)
returns public.patients
language plpgsql set search_path = '' as $$
declare p public.patients; a jsonb;
begin
  if not private.has_role('reception','nurse','doctor') then raise exception 'ไม่มีสิทธิ์ลงทะเบียนผู้ป่วย'; end if;
  if p_allergy_status = 'yes' and jsonb_array_length(coalesce(p_allergies, '[]')) = 0 then
    raise exception 'ระบุว่ามีประวัติแพ้ยา ต้องใส่รายการยาที่แพ้อย่างน้อย 1 รายการ';
  end if;
  insert into public.patients (cid, full_name, dob, sex, phone, rights, allergy_status, line_name, line_proxy)
  values (p_cid, trim(p_full_name), p_dob, p_sex, p_phone, p_rights, p_allergy_status, nullif(trim(p_line_name), ''), p_line_proxy)
  returning * into p;
  if p_allergy_status = 'yes' then
    for a in select * from jsonb_array_elements(p_allergies) loop
      insert into public.patient_allergies (patient_id, agent, reaction) values (p.id, a ->> 'agent', a ->> 'reaction');
    end loop;
  end if;
  return p;
end $$;

-- Issue a queue number (counter, kiosk, LINE check-in, phone booking)
create function public.open_visit(p_patient uuid, p_channel public.queue_channel)
returns public.visits
language plpgsql set search_path = '' as $$
declare p public.patients; v public.visits; ap public.appointments; n int; d date := private.today(); ahead int;
begin
  if not private.has_role('reception') then raise exception 'ไม่มีสิทธิ์ออกคิว'; end if;
  select * into p from public.patients where id = p_patient;
  if p.id is null then raise exception 'ไม่พบผู้ป่วย'; end if;

  select * into v from public.visits
   where patient_id = p.id and visit_date = d and status not in ('done','cancelled');
  if v.id is not null then return v; end if;

  select * into ap from public.appointments
   where patient_id = p.id and appt_date = d and status = 'booked' for update;

  insert into public.queue_counters as q (clinic_id, day, channel, n) values (p.clinic_id, d, p_channel, 1)
  on conflict (clinic_id, day, channel) do update set n = q.n + 1
  returning q.n into n;

  insert into public.visits (clinic_id, patient_id, visit_date, vn, queue_no, channel, appointment_id)
  values (p.clinic_id, p.id, d, 'V' || to_char(d, 'YYMMDD') || '-' || lpad(nextval('public.visit_seq')::text, 5, '0'),
          p_channel::text || lpad(n::text, 3, '0'), p_channel, ap.id)
  returning * into v;

  if ap.id is not null then
    update public.appointments set status = 'checked', visit_id = v.id where id = ap.id;
  end if;

  select count(*) into ahead from public.visits
   where clinic_id = p.clinic_id and visit_date = d and status in ('triage','doctor') and id <> v.id;
  perform private.notify(p.id, format('%sได้คิว %s มีผู้ป่วยก่อนหน้า %s คน',
    case when ap.id is not null then 'เช็คอินแล้ว ' else '' end, v.queue_no, ahead));
  return v;
end $$;

-- Dispense with two-identifier check and FEFO lot picking.
-- Returns false (and records a near miss) when identity does not match.
create function public.dispense_visit(p_visit uuid, p_hn text, p_birth_year_be int)
returns boolean
language plpgsql set search_path = '' as $$
declare v public.visits; p public.patients; r record; l record; need int; take int;
begin
  if not private.has_role('pharmacist') then raise exception 'จ่ายยาได้เฉพาะเภสัชกร'; end if;
  select * into v from public.visits where id = p_visit for update;
  if v.status is distinct from 'pharmacy' then raise exception 'visit นี้ไม่ได้อยู่ที่ห้องยา'; end if;
  select * into p from public.patients where id = v.patient_id;

  if p.hn <> trim(p_hn) or extract(year from p.dob)::int + 543 <> p_birth_year_be then
    insert into public.incidents (clinic_id, kind, detail, patient_id)
    values (v.clinic_id, 'near_miss_identity',
            format('ห้องยา คิว %s: กรอก HN %s ปีเกิด %s ไม่ตรงกับผู้ป่วย', v.queue_no, p_hn, p_birth_year_be), p.id);
    return false;
  end if;

  for r in select x.*, x.qty - coalesce((select sum(d.qty) from public.dispensed d where d.prescription_id = x.id), 0) as remaining
           from public.prescriptions x where x.visit_id = v.id order by x.id loop
    need := r.remaining;
    for l in select * from public.drug_lots
             where drug_id = r.drug_id and qty > 0 and exp >= private.today()
             order by exp, id for update loop
      exit when need <= 0;
      take := least(need, l.qty);
      update public.drug_lots set qty = qty - take where id = l.id;
      insert into public.dispensed (clinic_id, prescription_id, lot_id, qty) values (v.clinic_id, r.id, l.id, take);
      insert into public.stock_moves (clinic_id, drug_id, lot_id, qty, kind, visit_id) values (v.clinic_id, r.drug_id, l.id, -take, 'dispense', v.id);
      need := need - take;
    end loop;
    if need > 0 then
      raise exception 'สต๊อก % ไม่พอ ขาด % ', (select name from public.drugs where id = r.drug_id), need;
    end if;
  end loop;

  update public.visits set status = 'payment' where id = v.id;
  return true;
end $$;

-- Bill is computed in the database from the clinic fee and drug prices.
-- Coverage rule is a placeholder: cash pays all, other rights covered.
create function public.pay_visit(p_visit uuid, p_method text)
returns public.bills
language plpgsql set search_path = '' as $$
declare v public.visits; p public.patients; b public.bills; fee numeric; tot numeric; cov numeric;
begin
  if not private.has_role('cashier') then raise exception 'รับชำระได้เฉพาะการเงิน'; end if;
  select * into v from public.visits where id = p_visit for update;
  if v.status is distinct from 'payment' then raise exception 'visit นี้ไม่ได้รอชำระเงิน'; end if;
  select * into p from public.patients where id = v.patient_id;
  select consult_fee into fee from public.clinics where id = v.clinic_id;
  select fee + coalesce(sum(r.qty * d.price), 0) into tot
    from public.prescriptions r join public.drugs d on d.id = r.drug_id where r.visit_id = v.id;
  cov := case when p.rights = 'cash' then 0 else tot end;

  insert into public.bills (clinic_id, visit_id, receipt_no, total, covered, copay, method)
  values (v.clinic_id, v.id, 'RC' || to_char(private.today(), 'YYMMDD') || '-' || lpad(nextval('public.receipt_seq')::text, 5, '0'),
          tot, cov, tot - cov, p_method)
  returning * into b;

  insert into public.bill_items (clinic_id, bill_id, description, qty, unit_price)
  select v.clinic_id, b.id, 'ค่าบริการทางการแพทย์', 1, fee
  union all
  select v.clinic_id, b.id, d.name, r.qty, d.price
    from public.prescriptions r join public.drugs d on d.id = r.drug_id where r.visit_id = v.id;

  update public.visits set status = 'done' where id = v.id;
  return b;
end $$;

create function public.receive_stock(p_drug bigint, p_lot text, p_exp date, p_qty int)
returns public.drug_lots
language plpgsql set search_path = '' as $$
declare l public.drug_lots;
begin
  if not private.has_role('pharmacist') then raise exception 'รับยาเข้าคลังได้เฉพาะเภสัชกร'; end if;
  if p_exp <= private.today() then raise exception 'ยาหมดอายุแล้ว รับเข้าไม่ได้'; end if;
  if p_qty <= 0 then raise exception 'จำนวนต้องมากกว่า 0'; end if;
  insert into public.drug_lots as x (clinic_id, drug_id, lot, exp, qty)
  values ((select clinic_id from public.drugs where id = p_drug), p_drug, trim(p_lot), p_exp, p_qty)
  on conflict (drug_id, lot, exp) do update set qty = x.qty + excluded.qty
  returning * into l;
  insert into public.stock_moves (clinic_id, drug_id, lot_id, qty, kind) values (l.clinic_id, p_drug, l.id, p_qty, 'receive');
  return l;
end $$;

-- Record that a staff member opened a patient's chart
create function public.log_patient_view(p_patient uuid, p_context text)
returns void
language plpgsql set search_path = '' as $$
begin
  insert into public.audit_log (clinic_id, actor, action, table_name, patient_id, detail)
  values (private.my_clinic(), private.my_name(), 'view', 'patients', p_patient, jsonb_build_object('context', p_context));
end $$;

-- Queue as staff see it, with how many are ahead at each station
create view public.queue_today with (security_invoker = true) as
select v.*, p.hn, p.full_name, p.line_name is not null as has_line,
       (row_number() over (partition by v.clinic_id, v.status order by coalesce(v.esi, 3), v.status_at) - 1)::int as ahead
  from public.visits v join public.patients p on p.id = v.patient_id
 where v.visit_date = private.today();

-- ---------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['clinics','staff','icd10','drug_groups','cross_reactivity','drug_interactions','drugs',
    'drug_lots','patients','patient_allergies','patient_meds','queue_policy','queue_counters','appointments','visits',
    'visit_status_log','visit_diagnoses','prescriptions','dispensed','stock_moves','drug_alerts','bills','bill_items',
    'line_messages','help_requests','incidents','audit_log']
  loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
  -- every staff member reads their own clinic's rows
  foreach t in array array['drugs','drug_lots','patients','patient_allergies','patient_meds','queue_policy',
    'queue_counters','appointments','visits','visit_status_log','visit_diagnoses','prescriptions','dispensed',
    'stock_moves','drug_alerts','bills','bill_items','line_messages','help_requests','incidents','staff']
  loop
    execute format('create policy "staff read own clinic" on public.%I for select to authenticated
                    using (clinic_id = (select private.my_clinic()))', t);
  end loop;
  -- reference tables: readable by staff
  foreach t in array array['icd10','drug_groups','cross_reactivity','drug_interactions'] loop
    execute format('create policy "staff read reference" on public.%I for select to authenticated
                    using ((select private.my_clinic()) is not null)', t);
  end loop;
end $$;

create policy "staff read own clinic" on public.clinics for select to authenticated
  using (id = (select private.my_clinic()));
create policy "admin updates clinic" on public.clinics for update to authenticated
  using (id = (select private.my_clinic()) and (select private.has_role('admin')))
  with check (id = (select private.my_clinic()));

create policy "admin manages staff" on public.staff for insert to authenticated
  with check (clinic_id = (select private.my_clinic()) and (select private.has_role('admin')));
create policy "admin updates staff" on public.staff for update to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.has_role('admin')))
  with check (clinic_id = (select private.my_clinic()));

create policy "pharmacist manages drugs" on public.drugs for insert to authenticated
  with check (clinic_id = (select private.my_clinic()) and (select private.has_role('pharmacist')));
create policy "pharmacist updates drugs" on public.drugs for update to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.has_role('pharmacist')))
  with check (clinic_id = (select private.my_clinic()));

create policy "pharmacist adds lots" on public.drug_lots for insert to authenticated
  with check (clinic_id = (select private.my_clinic()) and (select private.has_role('pharmacist')));
create policy "pharmacist updates lots" on public.drug_lots for update to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.has_role('pharmacist')))
  with check (clinic_id = (select private.my_clinic()));
create policy "pharmacist records moves" on public.stock_moves for insert to authenticated
  with check (clinic_id = (select private.my_clinic()) and (select private.has_role('pharmacist')) and by = (select auth.uid()));
create policy "pharmacist records dispensing" on public.dispensed for insert to authenticated
  with check (clinic_id = (select private.my_clinic()) and (select private.has_role('pharmacist')) and by = (select auth.uid()));

create policy "front staff register patients" on public.patients for insert to authenticated
  with check (clinic_id = (select private.my_clinic()) and (select private.has_role('reception','nurse','doctor')));
create policy "front staff update patients" on public.patients for update to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.has_role('reception','nurse','doctor')))
  with check (clinic_id = (select private.my_clinic()));

create policy "clinical staff add allergies" on public.patient_allergies for insert to authenticated
  with check (clinic_id = (select private.my_clinic()) and (select private.has_role('reception','nurse','doctor','pharmacist')));

create policy "doctor/pharmacist add chronic meds" on public.patient_meds for insert to authenticated
  with check (clinic_id = (select private.my_clinic()) and (select private.has_role('doctor','pharmacist')));
create policy "doctor/pharmacist remove chronic meds" on public.patient_meds for delete to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.has_role('doctor','pharmacist')));

create policy "admin sets queue policy" on public.queue_policy for insert to authenticated
  with check (clinic_id = (select private.my_clinic()) and (select private.has_role('admin')));
create policy "admin updates queue policy" on public.queue_policy for update to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.has_role('admin')))
  with check (clinic_id = (select private.my_clinic()));

create policy "reception issues numbers" on public.queue_counters for insert to authenticated
  with check (clinic_id = (select private.my_clinic()) and (select private.has_role('reception')));
create policy "reception bumps numbers" on public.queue_counters for update to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.has_role('reception')))
  with check (clinic_id = (select private.my_clinic()));

create policy "reception books" on public.appointments for insert to authenticated
  with check (clinic_id = (select private.my_clinic()) and (select private.has_role('reception')));
create policy "reception updates bookings" on public.appointments for update to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.has_role('reception')))
  with check (clinic_id = (select private.my_clinic()));

create policy "reception opens visits" on public.visits for insert to authenticated
  with check (clinic_id = (select private.my_clinic()) and (select private.has_role('reception')));
-- any staff may update; visits_guard decides which columns/transitions per role
create policy "staff update visits" on public.visits for update to authenticated
  using (clinic_id = (select private.my_clinic()))
  with check (clinic_id = (select private.my_clinic()));

create policy "doctor diagnoses" on public.visit_diagnoses for insert to authenticated
  with check (clinic_id = (select private.my_clinic()) and (select private.has_role('doctor')));
create policy "doctor removes diagnosis" on public.visit_diagnoses for delete to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.has_role('doctor')));

create policy "doctor prescribes" on public.prescriptions for insert to authenticated
  with check (clinic_id = (select private.my_clinic()) and (select private.has_role('doctor')));
create policy "doctor edits prescription" on public.prescriptions for update to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.has_role('doctor')))
  with check (clinic_id = (select private.my_clinic()));
create policy "doctor removes prescription" on public.prescriptions for delete to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.has_role('doctor')));

create policy "clinicians log alerts" on public.drug_alerts for insert to authenticated
  with check (clinic_id = (select private.my_clinic()) and (select private.has_role('doctor','pharmacist')) and by = (select auth.uid()));

create policy "cashier bills" on public.bills for insert to authenticated
  with check (clinic_id = (select private.my_clinic()) and (select private.has_role('cashier')) and by = (select auth.uid()));
create policy "cashier bill items" on public.bill_items for insert to authenticated
  with check (clinic_id = (select private.my_clinic()) and (select private.has_role('cashier')));

create policy "staff open help requests" on public.help_requests for insert to authenticated
  with check (clinic_id = (select private.my_clinic()));
create policy "staff resolve help requests" on public.help_requests for update to authenticated
  using (clinic_id = (select private.my_clinic()))
  with check (clinic_id = (select private.my_clinic()) and resolved_by = (select auth.uid()));

create policy "staff report incidents" on public.incidents for insert to authenticated
  with check (clinic_id = (select private.my_clinic()) and reported_by = (select auth.uid()));

-- audit: only admin reads; staff may add their own 'view' entries
create policy "admin reads audit" on public.audit_log for select to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.has_role('admin')));
create policy "staff log own views" on public.audit_log for insert to authenticated
  with check (clinic_id = (select private.my_clinic()) and user_id = (select auth.uid()) and action = 'view');

-- ---------------------------------------------------------------------
-- Grants: anon gets nothing; authenticated gets table privileges that
-- RLS then narrows. Audit log is never updatable or deletable.
-- ---------------------------------------------------------------------
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke all on all functions in schema public from public, anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke update, delete, truncate on public.audit_log from authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;

revoke all on all functions in schema private from public;
grant execute on function private.my_clinic(), private.my_name(), private.today(), private.local_now(),
  private.cid_ok(text), private.station(public.visit_status) to authenticated;
grant execute on function private.has_role(public.staff_role[]) to authenticated;
grant execute on function private.notify(uuid, text) to authenticated;
