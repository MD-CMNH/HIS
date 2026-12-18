-- =====================================================================
-- Porter dispatch (เวรเปล): floors and pickup points, equipment, transport
-- jobs with a six-step timeline, porter duty, KPIs, and LINE alerts for
-- porters.
--
-- Security
--   * Porters are staff with role 'porter'. They see porter data only:
--     the clinical "staff read own clinic" policies are rewritten below
--     so porters cannot read patients, visits, prescriptions, bills, ...
--     A job carries a short patient label (HN, name, age, sex) so the
--     porter can check the wristband before moving the patient.
--   * porter_jobs / porter_job_staff / porter_duty are written only by
--     the functions below (no insert/update grants).
--   * LINE messages to porters never contain the patient's name or HN.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Clinical tables: everyone in the clinic except porters
-- ---------------------------------------------------------------------
create function private.my_clinic_clinical() returns uuid
language sql stable security definer set search_path = '' as $$
  select clinic_id from public.staff
   where user_id = (select auth.uid()) and active and role <> 'porter'
$$;

do $$
declare r record;
begin
  for r in select tablename from pg_policies
            where schemaname = 'public' and policyname = 'staff read own clinic'
              and tablename not in ('staff', 'clinics')
  loop
    execute format('drop policy "staff read own clinic" on public.%I', r.tablename);
    execute format('create policy "staff read own clinic" on public.%I for select to authenticated
                    using (clinic_id = (select private.my_clinic_clinical()))', r.tablename);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Layout: floors and points (rooms, wards, exits) on a grid, used by
-- the request form and drawn by the 3D map
-- ---------------------------------------------------------------------
create type public.porter_priority as enum ('stat', 'urgent', 'normal', 'scheduled');
create type public.porter_status as enum ('requested', 'assigned', 'at_pickup', 'in_transit', 'delivered', 'completed', 'cancelled');
create type public.porter_equipment_kind as enum ('wheelchair', 'stretcher', 'bed', 'incubator', 'walk');

create table public.porter_floors (
  clinic_id uuid not null default private.my_clinic() references public.clinics(id),
  level     int  not null check (level between -5 and 60),
  name      text not null check (length(trim(name)) between 1 and 60),
  primary key (clinic_id, level)
);

create table public.porter_locations (
  id         bigint generated always as identity primary key,
  clinic_id  uuid not null default private.my_clinic() references public.clinics(id),
  level      int  not null,
  name       text not null check (length(trim(name)) between 1 and 60),
  kind       text not null default 'other'
             check (kind in ('er','opd','ward','icu','or','imaging','lab','pharmacy','exit','lift','other')),
  -- footprint on the floor grid (cells), for the 3D map
  x          int not null default 0 check (x between 0 and 39),
  y          int not null default 0 check (y between 0 and 39),
  w          int not null default 3 check (w between 1 and 20),
  d          int not null default 2 check (d between 1 and 20),
  restricted boolean not null default false,  -- closed / infection-control area
  active     boolean not null default true,
  foreign key (clinic_id, level) references public.porter_floors(clinic_id, level) on update cascade,
  unique (clinic_id, level, name)
);
create index porter_locations_clinic_idx on public.porter_locations(clinic_id, level);

create table public.porter_equipment (
  id        bigint generated always as identity primary key,
  clinic_id uuid not null default private.my_clinic() references public.clinics(id),
  kind      public.porter_equipment_kind not null check (kind <> 'walk'),
  code      text not null check (code ~ '^[A-Za-z0-9-]{1,20}$'),
  status    text not null default 'available' check (status in ('available', 'in_use', 'maintenance')),
  active    boolean not null default true,
  unique (clinic_id, code)
);
create index porter_equipment_clinic_idx on public.porter_equipment(clinic_id, kind);

-- who is on shift now
create table public.porter_duty (
  user_id   uuid primary key references public.staff(user_id) on delete cascade,
  clinic_id uuid not null references public.clinics(id),
  on_duty   boolean not null default false,
  since     timestamptz not null default now()
);
create index porter_duty_clinic_idx on public.porter_duty(clinic_id);

create table public.porter_counters (
  clinic_id uuid primary key references public.clinics(id),
  n         int not null default 0
);

create table public.porter_jobs (
  id             bigint generated always as identity primary key,
  clinic_id      uuid not null references public.clinics(id),
  job_no         int  not null,
  patient_id     uuid references public.patients(id),
  patient_label  text,                       -- HN · name · age sex, for the wristband check
  from_id        bigint not null references public.porter_locations(id),
  from_detail    text check (length(from_detail) <= 40),   -- bed / room number
  to_id          bigint not null references public.porter_locations(id),
  to_detail      text check (length(to_detail) <= 40),
  priority       public.porter_priority not null default 'normal',
  due_at         timestamptz,                -- requested pickup time (scheduled jobs)
  equipment      public.porter_equipment_kind not null default 'wheelchair',
  equipment_id   bigint references public.porter_equipment(id),
  needs          text[] not null default '{}'
                 check (needs <@ array['oxygen','iv','monitor','isolation','nurse_escort','fall_risk']),
  porters_needed int  not null default 1 check (porters_needed between 1 and 4),
  note           text check (length(note) <= 300),
  status         public.porter_status not null default 'requested',
  requested_by   uuid references public.staff(user_id),
  requested_at   timestamptz not null default now(),
  assigned_at    timestamptz,
  pickup_at      timestamptz,
  transit_at     timestamptz,
  delivered_at   timestamptz,
  completed_at   timestamptz,
  cancelled_at   timestamptz,
  cancel_reason  text,
  unique (clinic_id, job_no),
  check (from_id <> to_id),
  check (priority <> 'scheduled' or due_at is not null)
);
create index porter_jobs_clinic_idx on public.porter_jobs(clinic_id, requested_at desc);
create index porter_jobs_open_idx on public.porter_jobs(clinic_id) where status not in ('completed', 'cancelled');
create index porter_jobs_patient_idx on public.porter_jobs(patient_id);
create index porter_jobs_from_idx on public.porter_jobs(from_id);
create index porter_jobs_to_idx on public.porter_jobs(to_id);
create index porter_jobs_equipment_idx on public.porter_jobs(equipment_id);
create index porter_jobs_requested_by_idx on public.porter_jobs(requested_by);

create table public.porter_job_staff (
  job_id      bigint not null references public.porter_jobs(id) on delete cascade,
  user_id     uuid   not null references public.staff(user_id),
  clinic_id   uuid   not null references public.clinics(id),
  assigned_at timestamptz not null default now(),
  primary key (job_id, user_id)
);
create index porter_job_staff_user_idx on public.porter_job_staff(user_id);
create index porter_job_staff_clinic_idx on public.porter_job_staff(clinic_id);

-- ---------------------------------------------------------------------
-- LINE for staff: an 8-digit code links a staff member's LINE (patient
-- codes are 6 digits), and a separate outbox carries porter alerts
-- ---------------------------------------------------------------------
create table public.staff_line_links (
  user_id      uuid primary key references public.staff(user_id) on delete cascade,
  clinic_id    uuid not null references public.clinics(id),
  line_user_id text not null unique check (line_user_id ~ '^U[0-9a-f]{32}$'),
  display_name text,
  created_at   timestamptz not null default now()
);
create index staff_line_links_clinic_idx on public.staff_line_links(clinic_id);

create table private.staff_line_codes (
  code       text primary key check (code ~ '^\d{8}$'),
  user_id    uuid not null references public.staff(user_id) on delete cascade,
  clinic_id  uuid not null references public.clinics(id),
  expires_at timestamptz not null default now() + interval '15 minutes',
  used_at    timestamptz
);
create index staff_line_codes_user_idx on private.staff_line_codes(user_id);
create index staff_line_codes_clinic_idx on private.staff_line_codes(clinic_id);

create table public.staff_line_messages (
  id          bigint generated always as identity primary key,
  clinic_id   uuid not null references public.clinics(id),
  user_id     uuid not null references public.staff(user_id) on delete cascade,
  job_id      bigint references public.porter_jobs(id) on delete set null,
  body        text not null,
  buttons     jsonb,                          -- [{label, data}] quick-reply postbacks
  created_at  timestamptz not null default now(),
  send_status text not null default 'pending' check (send_status in ('pending','sending','sent','no_link','failed')),
  attempts    int not null default 0,
  claimed_at  timestamptz,
  sent_at     timestamptz,
  last_error  text
);
create index staff_line_messages_pending_idx on public.staff_line_messages(created_at) where send_status in ('pending','sending');
create index staff_line_messages_clinic_idx on public.staff_line_messages(clinic_id, created_at desc);
create index staff_line_messages_user_idx on public.staff_line_messages(user_id);
create index staff_line_messages_job_idx on public.staff_line_messages(job_id);

create trigger staff_line_messages_kick after insert on public.staff_line_messages
  for each statement execute function private.line_messages_kick();

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
create function private.porter_sla_min(p public.porter_priority) returns int
language sql immutable set search_path = '' as $$
  select case p when 'stat' then 5 when 'urgent' then 10 when 'normal' then 20 else 10 end
$$;

-- minutes from request (or the booked time) to arrival at the pickup point
create function private.porter_wait_min(j public.porter_jobs) returns numeric
language sql immutable set search_path = '' as $$
  select round(extract(epoch from (j.pickup_at - greatest(j.requested_at, coalesce(j.due_at, j.requested_at)))) / 60.0, 1)
$$;

create function private.porter_job_code(n int) returns text
language sql immutable set search_path = '' as $$ select 'JOB-' || lpad(n::text, 4, '0') $$;

create function private.porter_priority_th(p public.porter_priority) returns text
language sql immutable set search_path = '' as $$
  select case p when 'stat' then 'ฉุกเฉิน' when 'urgent' then 'ด่วน' when 'normal' then 'ปกติ' else 'นัดล่วงหน้า' end
$$;

create function private.porter_equipment_th(k public.porter_equipment_kind) returns text
language sql immutable set search_path = '' as $$
  select case k when 'wheelchair' then 'รถเข็นนั่ง' when 'stretcher' then 'เปลนอน' when 'bed' then 'เตียง'
                when 'incubator' then 'ตู้อบเด็ก' else 'เดินพาไป' end
$$;

create function private.porter_place(p_id bigint, p_detail text) returns text
language sql stable security definer set search_path = '' as $$
  select 'ชั้น ' || l.level || ' ' || l.name || coalesce(' ' || nullif(trim(p_detail), ''), '')
    from public.porter_locations l where l.id = p_id
$$;

-- active staff row of a user (the caller in the app, or a LINE user)
create function private.staff_row(p_uid uuid) returns public.staff
language sql stable security definer set search_path = '' as $$
  select * from public.staff where user_id = p_uid and active
$$;

-- Queue a LINE alert to porters. No patient name or HN ever goes to LINE.
--   kind 'new'       -> porters on duty (all porters if nobody is on duty)
--   kind 'assigned'  -> porters on the job
--   kind 'cancelled' -> porters on the job
create function private.porter_alert(p_job bigint, p_kind text) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.porter_jobs; body text; btn jsonb;
begin
  select * into j from public.porter_jobs where id = p_job;
  body := format(E'%s %s [%s]\nรับที่: %s\nส่งที่: %s\nอุปกรณ์: %s%s%s',
    case p_kind when 'new' then 'งานเปลใหม่' when 'assigned' then 'ได้รับมอบหมายงาน' else 'ยกเลิกงาน' end,
    private.porter_job_code(j.job_no), private.porter_priority_th(j.priority),
    private.porter_place(j.from_id, j.from_detail), private.porter_place(j.to_id, j.to_detail),
    private.porter_equipment_th(j.equipment),
    case when cardinality(j.needs) > 0 then ' · ต้องดูแล ' || cardinality(j.needs) || ' รายการ (ดูในแอป)' else '' end,
    case when j.due_at is not null then E'\nเวลารับ: ' || to_char(j.due_at at time zone 'Asia/Bangkok', 'HH24:MI') else '' end);
  if p_kind = 'cancelled' then body := body || E'\nเหตุผล: ' || coalesce(j.cancel_reason, '-'); end if;

  btn := case p_kind
    when 'new' then jsonb_build_array(jsonb_build_object('label', 'รับงาน ' || private.porter_job_code(j.job_no), 'data', 'a=pa&x=' || j.id))
    when 'assigned' then jsonb_build_array(jsonb_build_object('label', 'ถึงจุดรับแล้ว', 'data', 'a=ps&x=' || j.id || '&t=at_pickup'))
    else null end;

  if p_kind = 'new' then
    insert into public.staff_line_messages (clinic_id, user_id, job_id, body, buttons)
    select j.clinic_id, s.user_id, j.id, body, btn
      from public.staff s
      join public.staff_line_links l on l.user_id = s.user_id
     where s.clinic_id = j.clinic_id and s.active and s.role = 'porter'
       and (exists (select 1 from public.porter_duty d where d.user_id = s.user_id and d.on_duty)
            or not exists (select 1 from public.porter_duty d join public.staff s2 on s2.user_id = d.user_id
                            where d.clinic_id = j.clinic_id and d.on_duty and s2.active));
  else
    insert into public.staff_line_messages (clinic_id, user_id, job_id, body, buttons)
    select j.clinic_id, js.user_id, j.id, body, btn
      from public.porter_job_staff js
      join public.staff_line_links l on l.user_id = js.user_id
     where js.job_id = j.id;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Requests and dispatch
-- ---------------------------------------------------------------------
-- p: {patient_id?, from_id, from_detail?, to_id, to_detail?, priority, due_at?,
--     equipment, needs[], porters_needed, note?}
create function private.porter_request(p jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.need_role('ขอเปลได้เฉพาะพยาบาล แพทย์ หรือเวชระเบียน', 'nurse', 'doctor', 'reception');
        pt public.patients; f public.porter_locations; t public.porter_locations;
        pr public.porter_priority := coalesce(p ->> 'priority', 'normal')::public.porter_priority;
        due timestamptz := nullif(p ->> 'due_at', '')::timestamptz;
        no int; jid bigint; lbl text;
begin
  select * into f from public.porter_locations where id = (p ->> 'from_id')::bigint and clinic_id = c and active;
  select * into t from public.porter_locations where id = (p ->> 'to_id')::bigint and clinic_id = c and active;
  if f.id is null or t.id is null then raise exception 'เลือกจุดรับและปลายทางของคลินิกนี้'; end if;
  if f.id = t.id then raise exception 'จุดรับกับปลายทางต้องไม่ใช่ที่เดียวกัน'; end if;
  if pr = 'scheduled' and (due is null or due < now() - interval '5 minutes' or due > now() + interval '14 days') then
    raise exception 'งานนัดล่วงหน้าต้องระบุเวลารับภายใน 14 วัน';
  end if;
  if pr <> 'scheduled' then due := null; end if;

  if nullif(p ->> 'patient_id', '') is not null then
    select * into pt from public.patients where id = (p ->> 'patient_id')::uuid and clinic_id = c;
    if pt.id is null then raise exception 'ไม่พบผู้ป่วย'; end if;
    lbl := format('HN %s · %s · %s ปี %s', pt.hn, pt.full_name,
                  extract(year from age(private.today(), pt.dob))::int, case pt.sex when 'F' then 'หญิง' else 'ชาย' end);
  end if;

  insert into public.porter_counters (clinic_id, n) values (c, 1)
  on conflict (clinic_id) do update set n = public.porter_counters.n + 1
  returning n into no;

  insert into public.porter_jobs (clinic_id, job_no, patient_id, patient_label, from_id, from_detail, to_id, to_detail,
                                  priority, due_at, equipment, needs, porters_needed, note, requested_by)
  values (c, no, pt.id, lbl, f.id, nullif(trim(p ->> 'from_detail'), ''), t.id, nullif(trim(p ->> 'to_detail'), ''),
          pr, due, coalesce(p ->> 'equipment', 'wheelchair')::public.porter_equipment_kind,
          coalesce((select array_agg(distinct x) from jsonb_array_elements_text(coalesce(p -> 'needs', '[]')) x), '{}'),
          coalesce((p ->> 'porters_needed')::int, 1), nullif(trim(p ->> 'note'), ''), (select auth.uid()))
  returning id into jid;

  perform private.porter_alert(jid, 'new');
  return jid;
end $$;

-- a porter takes a job (from the app or a LINE button)
create function private.porter_accept(p_uid uuid, p_job bigint) returns text
language plpgsql security definer set search_path = '' as $$
declare s public.staff := private.staff_row(p_uid); j public.porter_jobs; n int;
begin
  if s.user_id is null or s.role <> 'porter' then raise exception 'รับงานได้เฉพาะพนักงานเปล'; end if;
  select * into j from public.porter_jobs where id = p_job and clinic_id = s.clinic_id for update;
  if j.id is null then raise exception 'ไม่พบงาน'; end if;
  if exists (select 1 from public.porter_job_staff where job_id = j.id and user_id = s.user_id) then
    return private.porter_job_code(j.job_no) || ' เป็นงานของคุณอยู่แล้ว';
  end if;
  if j.status not in ('requested', 'assigned') then raise exception '% รับไม่ได้แล้ว (งานเริ่มหรือปิดไปแล้ว)', private.porter_job_code(j.job_no); end if;
  select count(*) into n from public.porter_job_staff where job_id = j.id;
  if n >= j.porters_needed then raise exception '% มีพนักงานครบแล้ว', private.porter_job_code(j.job_no); end if;

  insert into public.porter_job_staff (job_id, user_id, clinic_id) values (j.id, s.user_id, s.clinic_id);
  update public.porter_jobs set status = 'assigned', assigned_at = coalesce(assigned_at, now()) where id = j.id;
  insert into public.porter_duty (user_id, clinic_id, on_duty) values (s.user_id, s.clinic_id, true)
  on conflict (user_id) do update set on_duty = true, since = case when public.porter_duty.on_duty then public.porter_duty.since else now() end;
  return format('รับงาน %s แล้ว ไปรับที่ %s', private.porter_job_code(j.job_no), private.porter_place(j.from_id, j.from_detail));
end $$;

-- a porter drops a job before reaching the patient
create function private.porter_release(p_uid uuid, p_job bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.staff := private.staff_row(p_uid); j public.porter_jobs;
begin
  select * into j from public.porter_jobs where id = p_job and clinic_id = s.clinic_id for update;
  if j.id is null then raise exception 'ไม่พบงาน'; end if;
  if j.status <> 'assigned' then raise exception 'คืนงานได้เฉพาะก่อนถึงจุดรับ'; end if;
  delete from public.porter_job_staff where job_id = j.id and user_id = s.user_id;
  if not found then raise exception 'ไม่ใช่งานของคุณ'; end if;
  if not exists (select 1 from public.porter_job_staff where job_id = j.id) then
    update public.porter_jobs set status = 'requested', assigned_at = null where id = j.id;
    perform private.porter_alert(j.id, 'new');
  end if;
end $$;

-- dispatcher (nurse, reception, admin) assigns porters
create function private.porter_assign(p_job bigint, p_users uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.need_role('มอบหมายงานได้เฉพาะพยาบาลหรือเวชระเบียน', 'nurse', 'reception');
        j public.porter_jobs; bad int;
begin
  select * into j from public.porter_jobs where id = p_job and clinic_id = c for update;
  if j.id is null then raise exception 'ไม่พบงาน'; end if;
  if j.status not in ('requested', 'assigned') then raise exception 'เปลี่ยนพนักงานได้เฉพาะก่อนถึงจุดรับ'; end if;
  if coalesce(cardinality(p_users), 0) = 0 or cardinality(p_users) > j.porters_needed then
    raise exception 'เลือกพนักงานเปล 1-% คน', j.porters_needed;
  end if;
  select count(*) into bad from unnest(p_users) u
   where not exists (select 1 from public.staff s where s.user_id = u and s.clinic_id = c and s.active and s.role = 'porter');
  if bad > 0 then raise exception 'เลือกได้เฉพาะพนักงานเปลของคลินิกนี้'; end if;

  delete from public.porter_job_staff where job_id = j.id and user_id <> all (p_users);
  insert into public.porter_job_staff (job_id, user_id, clinic_id)
  select j.id, u, c from unnest(p_users) u on conflict do nothing;
  update public.porter_jobs set status = 'assigned', assigned_at = coalesce(assigned_at, now()) where id = j.id;
  perform private.porter_alert(j.id, 'assigned');
end $$;

-- next step on the timeline; the porter on the job, or a dispatcher
create function private.porter_step(p_uid uuid, p_job bigint, p_to public.porter_status, p_equipment bigint default null)
returns text
language plpgsql security definer set search_path = '' as $$
declare s public.staff := private.staff_row(p_uid); j public.porter_jobs; e public.porter_equipment;
        mine boolean; nxt public.porter_status;
begin
  if s.user_id is null then raise exception 'ไม่มีสิทธิ์'; end if;
  select * into j from public.porter_jobs where id = p_job and clinic_id = s.clinic_id for update;
  if j.id is null then raise exception 'ไม่พบงาน'; end if;
  mine := exists (select 1 from public.porter_job_staff where job_id = j.id and user_id = s.user_id);
  if not mine and s.role not in ('admin', 'nurse', 'reception') then raise exception 'อัปเดตได้เฉพาะพนักงานเปลที่รับงานนี้'; end if;

  nxt := case j.status when 'assigned' then 'at_pickup' when 'at_pickup' then 'in_transit'
                       when 'in_transit' then 'delivered' when 'delivered' then 'completed' end;
  if nxt is null or p_to <> nxt then
    raise exception '% อยู่ในขั้น % ไปขั้นนี้ไม่ได้', private.porter_job_code(j.job_no), j.status;
  end if;

  if p_equipment is not null then
    if j.equipment = 'walk' then raise exception 'งานนี้เดินพาไป ไม่ต้องใช้อุปกรณ์'; end if;
    if j.status not in ('assigned', 'at_pickup') then raise exception 'เลือกอุปกรณ์ได้ก่อนเริ่มเคลื่อนย้าย'; end if;
    select * into e from public.porter_equipment where id = p_equipment and clinic_id = s.clinic_id and active for update;
    if e.id is null or e.kind <> j.equipment then raise exception 'เลือก%ที่ตรงกับงาน', private.porter_equipment_th(j.equipment); end if;
    if e.status <> 'available' and e.id is distinct from j.equipment_id then raise exception '% ไม่ว่าง', e.code; end if;
    if j.equipment_id is not null and j.equipment_id <> e.id then
      update public.porter_equipment set status = 'available' where id = j.equipment_id and status = 'in_use';
    end if;
    update public.porter_equipment set status = 'in_use' where id = e.id;
    j.equipment_id := e.id;
  end if;

  update public.porter_jobs set
    status = p_to, equipment_id = j.equipment_id,
    pickup_at = case when p_to = 'at_pickup' then now() else pickup_at end,
    transit_at = case when p_to = 'in_transit' then now() else transit_at end,
    delivered_at = case when p_to = 'delivered' then now() else delivered_at end,
    completed_at = case when p_to = 'completed' then now() else completed_at end
  where id = j.id;
  if p_to = 'completed' and j.equipment_id is not null then
    update public.porter_equipment set status = 'available' where id = j.equipment_id and status = 'in_use';
  end if;

  return private.porter_job_code(j.job_no) || ' ' || case p_to
    when 'at_pickup' then 'ถึงจุดรับแล้ว ตรวจป้ายข้อมือผู้ป่วยก่อนเคลื่อนย้าย'
    when 'in_transit' then 'กำลังเคลื่อนย้าย'
    when 'delivered' then 'ส่งถึงปลายทางแล้ว'
    else 'ปิดงานแล้ว (คืนอุปกรณ์)' end;
end $$;

create function private.porter_cancel(p_job bigint, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.need_role('ยกเลิกงานได้เฉพาะพยาบาล แพทย์ หรือเวชระเบียน', 'nurse', 'doctor', 'reception');
        j public.porter_jobs;
begin
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'ระบุเหตุผลที่ยกเลิก'; end if;
  select * into j from public.porter_jobs where id = p_job and clinic_id = c for update;
  if j.id is null then raise exception 'ไม่พบงาน'; end if;
  if j.status not in ('requested', 'assigned', 'at_pickup') then raise exception 'ยกเลิกได้เฉพาะก่อนเริ่มเคลื่อนย้าย'; end if;
  update public.porter_jobs set status = 'cancelled', cancelled_at = now(), cancel_reason = left(trim(p_reason), 200) where id = j.id;
  if j.equipment_id is not null then
    update public.porter_equipment set status = 'available' where id = j.equipment_id and status = 'in_use';
  end if;
  perform private.porter_alert(j.id, 'cancelled');
end $$;

create function private.porter_set_duty(p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.staff := private.staff_row((select auth.uid()));
begin
  if s.user_id is null or s.role <> 'porter' then raise exception 'เฉพาะพนักงานเปล'; end if;
  if not p_on and exists (select 1 from public.porter_job_staff js join public.porter_jobs j on j.id = js.job_id
                           where js.user_id = s.user_id and j.status in ('assigned','at_pickup','in_transit','delivered')) then
    raise exception 'ปิดงานที่ค้างอยู่ก่อนออกเวร';
  end if;
  insert into public.porter_duty (user_id, clinic_id, on_duty) values (s.user_id, s.clinic_id, p_on)
  on conflict (user_id) do update set on_duty = p_on,
    since = case when public.porter_duty.on_duty = p_on then public.porter_duty.since else now() end;
end $$;

-- ---------------------------------------------------------------------
-- KPIs for one day (Asia/Bangkok)
-- ---------------------------------------------------------------------
create function private.porter_kpi(p_day date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := private.my_clinic(); d date := coalesce(p_day, private.today());
        t0 timestamptz := (d::timestamp at time zone 'Asia/Bangkok'); t1 timestamptz := t0 + interval '1 day';
        y0 timestamptz := t0 - interval '1 day';
begin
  if c is null then raise exception 'ไม่มีสิทธิ์'; end if;
  return jsonb_build_object(
    'jobs', (select count(*) from public.porter_jobs where clinic_id = c and requested_at >= t0 and requested_at < t1 and status <> 'cancelled'),
    'jobs_prev', (select count(*) from public.porter_jobs where clinic_id = c and requested_at >= y0 and requested_at < t0 and status <> 'cancelled'),
    'waiting', (select count(*) from public.porter_jobs where clinic_id = c and status = 'requested'),
    'waiting_stat', (select count(*) from public.porter_jobs where clinic_id = c and status = 'requested' and priority = 'stat'),
    'active', (select count(*) from public.porter_jobs where clinic_id = c and status in ('assigned','at_pickup','in_transit','delivered')),
    'done', (select count(*) from public.porter_jobs where clinic_id = c and status = 'completed' and completed_at >= t0 and completed_at < t1),
    'avg_wait', (select round(avg(private.porter_wait_min(j)), 1) from public.porter_jobs j
                  where clinic_id = c and pickup_at >= t0 and pickup_at < t1),
    'avg_wait_prev', (select round(avg(private.porter_wait_min(j)), 1) from public.porter_jobs j
                  where clinic_id = c and pickup_at >= y0 and pickup_at < t0),
    'avg_move', (select round(avg(extract(epoch from (delivered_at - transit_at)) / 60.0), 1) from public.porter_jobs
                  where clinic_id = c and delivered_at >= t0 and delivered_at < t1 and transit_at is not null),
    'on_time', (select round(100.0 * avg(case when private.porter_wait_min(j) <= private.porter_sla_min(j.priority) then 1 else 0 end), 1)
                  from public.porter_jobs j where clinic_id = c and pickup_at >= t0 and pickup_at < t1),
    'on_time_prev', (select round(100.0 * avg(case when private.porter_wait_min(j) <= private.porter_sla_min(j.priority) then 1 else 0 end), 1)
                  from public.porter_jobs j where clinic_id = c and pickup_at >= y0 and pickup_at < t0),
    'porters', (select count(*) from public.staff where clinic_id = c and active and role = 'porter'),
    'on_duty', (select count(*) from public.porter_duty d join public.staff s on s.user_id = d.user_id
                 where d.clinic_id = c and d.on_duty and s.active),
    'busy', (select count(distinct js.user_id) from public.porter_job_staff js join public.porter_jobs j on j.id = js.job_id
              where j.clinic_id = c and j.status in ('assigned','at_pickup','in_transit','delivered')),
    'equipment', coalesce((select jsonb_object_agg(kind::text, jsonb_build_object('free', free, 'total', total)) from (
                   select kind, count(*) filter (where status = 'available') free, count(*) total
                     from public.porter_equipment where clinic_id = c and active group by kind) e), '{}'),
    'sla', jsonb_build_object('stat', 5, 'urgent', 10, 'normal', 20, 'scheduled', 10)
  );
end $$;

-- ---------------------------------------------------------------------
-- Staff LINE linking
-- ---------------------------------------------------------------------
create function private.staff_line_new_code() returns text
language plpgsql security definer set search_path = '' as $$
declare s public.staff := private.staff_row((select auth.uid())); c text;
begin
  if s.user_id is null then raise exception 'ไม่มีสิทธิ์'; end if;
  delete from private.staff_line_codes where expires_at < now() or used_at is not null or user_id = s.user_id;
  loop
    c := lpad((floor(random() * 100000000))::bigint::text, 8, '0');
    begin
      insert into private.staff_line_codes (code, user_id, clinic_id) values (c, s.user_id, s.clinic_id);
      return c;
    exception when unique_violation then
    end;
  end loop;
end $$;

-- line_link: 6 digits = patient code (unchanged), 8 digits = staff code
create or replace function public.line_link(p_user text, p_code text, p_display text)
returns text
language plpgsql set search_path = '' as $$
declare k public.line_link_codes; p public.patients; fails int; sc private.staff_line_codes; st public.staff;
begin
  select count(*) into fails from private.line_link_failures
   where line_user_id = p_user and at > now() - interval '1 hour';
  if fails >= 5 then
    return 'ใส่รหัสผิดหลายครั้ง กรุณารอ 1 ชั่วโมง หรือขอรหัสใหม่ที่เคาน์เตอร์';
  end if;

  if p_code ~ '^\d{8}$' then
    select * into sc from private.staff_line_codes
     where code = p_code and used_at is null and expires_at > now() for update;
    if sc.code is null then
      insert into private.line_link_failures (line_user_id) values (p_user);
      return 'รหัสพนักงานไม่ถูกต้องหรือหมดอายุแล้ว (ใช้ได้ 15 นาที) สร้างรหัสใหม่ในแอป';
    end if;
    update private.staff_line_codes set used_at = now() where code = sc.code;
    delete from public.staff_line_links where line_user_id = p_user and user_id <> sc.user_id;
    insert into public.staff_line_links (user_id, clinic_id, line_user_id, display_name)
    values (sc.user_id, sc.clinic_id, p_user, nullif(trim(p_display), ''))
    on conflict (user_id) do update set line_user_id = excluded.line_user_id, display_name = excluded.display_name, created_at = now();
    select * into st from public.staff where user_id = sc.user_id;
    insert into public.audit_log (clinic_id, actor, action, table_name, row_id, detail)
    values (sc.clinic_id, 'LINE', 'staff_line_link', 'staff_line_links', sc.user_id::text, jsonb_build_object('display_name', p_display));
    return format('เชื่อม LINE กับบัญชีพนักงาน %s แล้ว%s', st.display_name,
                  case when st.role = 'porter' then E'\nจะได้รับแจ้งงานเปลทาง LINE นี้ พิมพ์ "งานเปล" เพื่อดูงาน' else '' end);
  end if;

  select * into k from public.line_link_codes
   where code = p_code and used_at is null and expires_at > now() for update;
  if k.code is null then
    insert into private.line_link_failures (line_user_id) values (p_user);
    return 'รหัสไม่ถูกต้องหรือหมดอายุแล้ว (รหัสใช้ได้ 15 นาที) ขอรหัสใหม่ที่เคาน์เตอร์คลินิก';
  end if;

  update public.line_link_codes set used_at = now() where code = k.code;
  select * into p from public.patients where id = k.patient_id;
  insert into public.line_links (clinic_id, patient_id, line_user_id, display_name, is_proxy)
  values (k.clinic_id, k.patient_id, p_user, nullif(trim(p_display), ''), k.is_proxy)
  on conflict (patient_id, line_user_id) do update set display_name = excluded.display_name, is_proxy = excluded.is_proxy;

  insert into public.audit_log (clinic_id, actor, action, table_name, patient_id, detail)
  values (k.clinic_id, 'LINE', 'line_link', 'line_links', k.patient_id,
          jsonb_build_object('proxy', k.is_proxy, 'display_name', p_display));

  return format('เชื่อมต่อกับข้อมูลของ %s (HN %s) แล้ว%s ต่อไปจะได้รับแจ้งนัดและคิวทาง LINE นี้',
    p.full_name, p.hn, case when k.is_proxy then ' ในฐานะผู้ดูแล' else '' end);
end $$;

-- unfollow / "ยกเลิกการเชื่อมต่อ" also drops a staff link
create or replace function public.line_unlink_user(p_user text)
returns int
language plpgsql set search_path = '' as $$
declare n int; m int;
begin
  with d as (delete from public.line_links where line_user_id = p_user returning clinic_id, patient_id)
  insert into public.audit_log (clinic_id, actor, action, table_name, patient_id)
  select clinic_id, 'LINE', 'line_unlink', 'line_links', patient_id from d;
  get diagnostics n = row_count;
  with d as (delete from public.staff_line_links where line_user_id = p_user returning clinic_id, user_id)
  insert into public.audit_log (clinic_id, actor, action, table_name, row_id)
  select clinic_id, 'LINE', 'staff_line_unlink', 'staff_line_links', user_id::text from d;
  get diagnostics m = row_count;
  return n + m;
end $$;

-- Porter commands from LINE (service_role). Same reply shape as line_appt:
-- {text, options: [{label, data}]}
--   a=pl            list my jobs and open jobs
--   a=pa&x=<job>    accept a job
--   a=ps&x=<job>&t= move my job to the next step
create function public.line_porter(p_user text, p_args jsonb)
returns jsonb
language plpgsql set search_path = '' as $$
declare uid uuid; s public.staff; a text := coalesce(p_args ->> 'a', 'pl'); msg text; opts jsonb := '[]';
        r record; lines text[] := '{}'; jid bigint;
begin
  select l.user_id into uid from public.staff_line_links l join public.staff st on st.user_id = l.user_id
   where l.line_user_id = p_user and st.active;
  s := private.staff_row(uid);
  if s.user_id is null or s.role not in ('porter', 'admin') then
    return jsonb_build_object('text', 'LINE นี้ยังไม่ได้เชื่อมกับบัญชีพนักงานเปล สร้างรหัส 8 หลักในแอป แล้วส่งรหัสมาในแชทนี้');
  end if;

  begin
    if a = 'pa' then
      msg := private.porter_accept(uid, (p_args ->> 'x')::bigint);
      jid := (p_args ->> 'x')::bigint;
    elsif a = 'ps' then
      msg := private.porter_step(uid, (p_args ->> 'x')::bigint, (p_args ->> 't')::public.porter_status);
      jid := (p_args ->> 'x')::bigint;
    end if;
  exception when others then
    msg := sqlerrm;
  end;

  -- next button for the job just touched, if it is mine and still open
  if jid is not null then
    select j.id, j.status into r from public.porter_jobs j
      join public.porter_job_staff js on js.job_id = j.id and js.user_id = uid
     where j.id = jid and j.status in ('assigned','at_pickup','in_transit','delivered');
    if r.id is not null then
      opts := opts || jsonb_build_object('label', case r.status when 'assigned' then 'ถึงจุดรับแล้ว' when 'at_pickup' then 'เริ่มเคลื่อนย้าย'
                                                                when 'in_transit' then 'ส่งถึงปลายทาง' else 'คืนอุปกรณ์ ปิดงาน' end,
                                         'data', format('a=ps&x=%s&t=%s', r.id, case r.status when 'assigned' then 'at_pickup'
                                                        when 'at_pickup' then 'in_transit' when 'in_transit' then 'delivered' else 'completed' end));
    end if;
  end if;

  for r in select j.* from public.porter_jobs j join public.porter_job_staff js on js.job_id = j.id and js.user_id = uid
            where j.status in ('assigned','at_pickup','in_transit','delivered') order by j.requested_at loop
    lines := lines || format('• %s [%s] %s → %s', private.porter_job_code(r.job_no), private.porter_priority_th(r.priority),
                             private.porter_place(r.from_id, r.from_detail), private.porter_place(r.to_id, r.to_detail));
  end loop;
  msg := coalesce(msg || E'\n\n', '') || case when cardinality(lines) > 0 then E'งานของฉัน\n' || array_to_string(lines, E'\n') else 'ไม่มีงานค้าง' end;

  lines := '{}';
  for r in select j.* from public.porter_jobs j
            where j.clinic_id = s.clinic_id and j.status = 'requested'
            order by case j.priority when 'stat' then 0 when 'urgent' then 1 when 'normal' then 2 else 3 end,
                     coalesce(j.due_at, j.requested_at) limit 5 loop
    lines := lines || format('• %s [%s] %s → %s', private.porter_job_code(r.job_no), private.porter_priority_th(r.priority),
                             private.porter_place(r.from_id, r.from_detail), private.porter_place(r.to_id, r.to_detail));
    opts := opts || jsonb_build_object('label', 'รับ ' || private.porter_job_code(r.job_no), 'data', 'a=pa&x=' || r.id);
  end loop;
  if cardinality(lines) > 0 then msg := msg || E'\n\nงานรอรับ\n' || array_to_string(lines, E'\n'); end if;

  return jsonb_build_object('text', left(msg, 4800), 'options', opts);
end $$;

-- outbox for staff (same claim/mark protocol as line_claim / line_mark)
create function public.staff_line_claim(p_limit int default 50)
returns table (id bigint, body text, recipients text[], buttons jsonb)
language plpgsql set search_path = '' as $$
begin
  return query
  with c as (
    select m.id from public.staff_line_messages m
     where m.send_status = 'pending' or (m.send_status = 'sending' and m.claimed_at < now() - interval '5 minutes')
     order by m.created_at limit p_limit for update skip locked),
  u as (
    update public.staff_line_messages m set send_status = 'sending', claimed_at = now(), attempts = m.attempts + 1
      from c where m.id = c.id
    returning m.id, m.body, m.user_id, m.buttons)
  select u.id, u.body,
         coalesce((select array_agg(l.line_user_id) from public.staff_line_links l where l.user_id = u.user_id), '{}'),
         u.buttons
    from u;
end $$;

create function public.staff_line_mark(p_id bigint, p_status text, p_error text default null)
returns void
language plpgsql set search_path = '' as $$
begin
  update public.staff_line_messages m
     set send_status = case when p_status = 'retry' and m.attempts >= 5 then 'failed'
                            when p_status = 'retry' then 'pending' else p_status end,
         sent_at = case when p_status = 'sent' then now() else m.sent_at end,
         last_error = p_error
   where m.id = p_id;
end $$;

-- ---------------------------------------------------------------------
-- Public API (thin invoker wrappers)
-- ---------------------------------------------------------------------
create function public.porter_request(p jsonb) returns bigint
language sql set search_path = '' as $$ select private.porter_request(p) $$;
create function public.porter_accept(p_job bigint) returns text
language sql set search_path = '' as $$ select private.porter_accept((select auth.uid()), p_job) $$;
create function public.porter_release(p_job bigint) returns void
language sql set search_path = '' as $$ select private.porter_release((select auth.uid()), p_job) $$;
create function public.porter_assign(p_job bigint, p_users uuid[]) returns void
language sql set search_path = '' as $$ select private.porter_assign(p_job, p_users) $$;
create function public.porter_step(p_job bigint, p_to public.porter_status, p_equipment bigint default null) returns text
language sql set search_path = '' as $$ select private.porter_step((select auth.uid()), p_job, p_to, p_equipment) $$;
create function public.porter_cancel(p_job bigint, p_reason text) returns void
language sql set search_path = '' as $$ select private.porter_cancel(p_job, p_reason) $$;
create function public.porter_set_duty(p_on boolean) returns void
language sql set search_path = '' as $$ select private.porter_set_duty(p_on) $$;
create function public.porter_kpi(p_day date default null) returns jsonb
language sql stable set search_path = '' as $$ select private.porter_kpi(p_day) $$;
create function public.staff_line_new_code() returns text
language sql set search_path = '' as $$ select private.staff_line_new_code() $$;

-- ---------------------------------------------------------------------
-- RLS, grants, audit, realtime
-- ---------------------------------------------------------------------
alter table public.porter_floors enable row level security;
alter table public.porter_locations enable row level security;
alter table public.porter_equipment enable row level security;
alter table public.porter_duty enable row level security;
alter table public.porter_counters enable row level security;
alter table public.porter_jobs enable row level security;
alter table public.porter_job_staff enable row level security;
alter table public.staff_line_links enable row level security;
alter table private.staff_line_codes enable row level security;
alter table public.staff_line_messages enable row level security;

do $$
declare t text;
begin
  foreach t in array array['porter_floors','porter_locations','porter_equipment','porter_duty','porter_jobs','porter_job_staff'] loop
    execute format('create policy "staff read own clinic" on public.%I for select to authenticated
                    using (clinic_id = (select private.my_clinic()))', t);
  end loop;
  foreach t in array array['porter_floors','porter_locations','porter_equipment'] loop
    execute format('create policy "admin adds" on public.%I for insert to authenticated
                    with check (clinic_id = (select private.my_clinic()) and (select private.has_role(''admin'')))', t);
    execute format('create policy "admin edits" on public.%I for update to authenticated
                    using (clinic_id = (select private.my_clinic()) and (select private.has_role(''admin'')))
                    with check (clinic_id = (select private.my_clinic()))', t);
    execute format('create policy "admin removes" on public.%I for delete to authenticated
                    using (clinic_id = (select private.my_clinic()) and (select private.has_role(''admin'')))', t);
  end loop;
end $$;

create policy "own link or admin" on public.staff_line_links for select to authenticated
  using (clinic_id = (select private.my_clinic())
         and (user_id = (select auth.uid()) or (select private.has_role('admin'))));
create policy "unlink own or admin" on public.staff_line_links for delete to authenticated
  using (clinic_id = (select private.my_clinic())
         and (user_id = (select auth.uid()) or (select private.has_role('admin'))));
create policy "admin reads staff outbox" on public.staff_line_messages for select to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.has_role('admin')));

revoke all on public.porter_floors, public.porter_locations, public.porter_equipment, public.porter_duty,
  public.porter_counters, public.porter_jobs, public.porter_job_staff, public.staff_line_links,
  public.staff_line_messages from anon, authenticated;
revoke all on private.staff_line_codes from public;
grant select, insert, update, delete on public.porter_floors, public.porter_locations, public.porter_equipment to authenticated;
grant select on public.porter_duty, public.porter_jobs, public.porter_job_staff, public.staff_line_messages to authenticated;
grant select, delete on public.staff_line_links to authenticated;

do $$
declare t text;
begin
  foreach t in array array['porter_floors','porter_locations','porter_equipment','porter_jobs','porter_job_staff','staff_line_links'] loop
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$I
                    for each row execute function private.audit_row()', t);
  end loop;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'private.my_clinic_clinical()', 'private.porter_sla_min(public.porter_priority)',
    'private.porter_wait_min(public.porter_jobs)', 'private.porter_job_code(int)',
    'private.porter_priority_th(public.porter_priority)', 'private.porter_equipment_th(public.porter_equipment_kind)',
    'private.porter_place(bigint,text)', 'private.staff_row(uuid)', 'private.porter_alert(bigint,text)',
    'private.porter_request(jsonb)', 'private.porter_accept(uuid,bigint)', 'private.porter_release(uuid,bigint)',
    'private.porter_assign(bigint,uuid[])', 'private.porter_step(uuid,bigint,public.porter_status,bigint)',
    'private.porter_cancel(bigint,text)', 'private.porter_set_duty(boolean)', 'private.porter_kpi(date)',
    'private.staff_line_new_code()']
  loop
    execute format('revoke all on function %s from public', f);
  end loop;
  -- the app reaches these through the public wrappers (invoker), which run as the caller
  foreach f in array array[
    'private.my_clinic_clinical()', 'private.porter_request(jsonb)', 'private.porter_accept(uuid,bigint)',
    'private.porter_release(uuid,bigint)', 'private.porter_assign(bigint,uuid[])',
    'private.porter_step(uuid,bigint,public.porter_status,bigint)', 'private.porter_cancel(bigint,text)',
    'private.porter_set_duty(boolean)', 'private.porter_kpi(date)', 'private.staff_line_new_code()']
  loop
    execute format('grant execute on function %s to authenticated', f);
  end loop;

  foreach f in array array[
    'public.porter_request(jsonb)', 'public.porter_accept(bigint)', 'public.porter_release(bigint)',
    'public.porter_assign(bigint,uuid[])', 'public.porter_step(bigint,public.porter_status,bigint)',
    'public.porter_cancel(bigint,text)', 'public.porter_set_duty(boolean)', 'public.porter_kpi(date)',
    'public.staff_line_new_code()']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;

  foreach f in array array['public.line_porter(text,jsonb)', 'public.staff_line_claim(int)', 'public.staff_line_mark(bigint,text,text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function %s to service_role', f);
    end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update, delete on all tables in schema public to service_role;
    grant select, insert, update on private.staff_line_codes to service_role;
    grant execute on function private.porter_accept(uuid,bigint), private.porter_step(uuid,bigint,public.porter_status,bigint),
      private.staff_row(uuid), private.porter_place(bigint,text), private.porter_job_code(int),
      private.porter_priority_th(public.porter_priority) to service_role;
  end if;
end $$;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.porter_jobs, public.porter_job_staff,
      public.porter_duty, public.porter_equipment;
  end if;
end $$;

-- retry sweep now also covers the staff outbox
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('line-send-sweep', '* * * * *',
      $job$select private.kick_line_sender()
             where exists (select 1 from public.line_messages where send_status in ('pending','sending'))
                or exists (select 1 from public.staff_line_messages where send_status in ('pending','sending'))$job$);
  end if;
end $$;
