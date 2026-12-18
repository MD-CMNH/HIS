-- =====================================================================
-- LINE Official Account
--   * Staff create a one-time 6-digit code; the patient (or a relative)
--     sends it to the clinic's LINE OA, which links that LINE user.
--   * line_messages is an outbox: the line-send Edge Function claims
--     pending rows and pushes them to every linked LINE user.
--   * The line-webhook Edge Function answers commands (link, queue
--     status, check-in) through the service_role-only functions below.
-- =====================================================================

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Links between patients and LINE users (a relative may link several
-- patients, a patient may have several relatives)
-- ---------------------------------------------------------------------
create table public.line_links (
  id           bigint generated always as identity primary key,
  clinic_id    uuid not null references public.clinics(id),
  patient_id   uuid not null references public.patients(id),
  line_user_id text not null check (line_user_id ~ '^U[0-9a-f]{32}$'),
  display_name text,
  is_proxy     boolean not null default false,
  created_at   timestamptz not null default now(),
  unique (patient_id, line_user_id)
);
create index line_links_user_idx on public.line_links(line_user_id);
create index line_links_clinic_idx on public.line_links(clinic_id);

create table public.line_link_codes (
  code       text primary key check (code ~ '^\d{6}$'),
  clinic_id  uuid not null default private.my_clinic() references public.clinics(id),
  patient_id uuid not null references public.patients(id),
  is_proxy   boolean not null default false,
  expires_at timestamptz not null default now() + interval '15 minutes',
  created_by uuid default auth.uid(),
  used_at    timestamptz
);
create index line_link_codes_patient_idx on public.line_link_codes(patient_id);
create index line_link_codes_clinic_idx on public.line_link_codes(clinic_id);

-- wrong codes per LINE user, to stop guessing
create table private.line_link_failures (
  line_user_id text not null,
  at           timestamptz not null default now()
);
create index line_link_failures_idx on private.line_link_failures(line_user_id, at);

-- Outbox state
alter table public.line_messages
  add column send_status text not null default 'pending'
    check (send_status in ('pending','sending','sent','no_link','failed','inbound')),
  add column attempts   int not null default 0,
  add column claimed_at timestamptz,
  add column last_error text;
update public.line_messages set send_status = case when from_patient then 'inbound' when sent_at is not null then 'sent' else 'pending' end;
drop index if exists public.line_messages_unsent_idx;
create index line_messages_pending_idx on public.line_messages(created_at) where send_status in ('pending','sending');
create index line_messages_inbound_idx on public.line_messages(clinic_id, created_at desc) where from_patient;

-- patients.line_name / line_proxy mirror the links so the staff UI and
-- private.notify keep working: set while at least one link exists.
create function private.sync_line_name() returns trigger
language plpgsql security definer set search_path = '' as $$
declare pid uuid := coalesce(new.patient_id, old.patient_id); l public.line_links;
begin
  select * into l from public.line_links where patient_id = pid order by is_proxy, created_at desc limit 1;
  update public.patients
     set line_name = case when l.id is null then null else coalesce(l.display_name, 'LINE') end,
         line_proxy = coalesce(l.is_proxy, false)
   where id = pid;
  return null;
end $$;
create trigger line_links_sync after insert or delete on public.line_links
  for each row execute function private.sync_line_name();

-- ---------------------------------------------------------------------
-- Opening a visit: shared by staff (open_visit) and LINE check-in
-- ---------------------------------------------------------------------
create function private.open_visit_core(p_patient uuid, p_channel public.queue_channel)
returns public.visits
language plpgsql set search_path = '' as $$
declare p public.patients; v public.visits; ap public.appointments; n int; d date := private.today(); ahead int;
begin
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

create or replace function public.open_visit(p_patient uuid, p_channel public.queue_channel)
returns public.visits
language plpgsql set search_path = '' as $$
begin
  if not private.has_role('reception') then raise exception 'ไม่มีสิทธิ์ออกคิว'; end if;
  return private.open_visit_core(p_patient, p_channel);
end $$;

-- ---------------------------------------------------------------------
-- Staff side
-- ---------------------------------------------------------------------
create function public.line_new_code(p_patient uuid, p_proxy boolean default false)
returns text
language plpgsql set search_path = '' as $$
declare c text; pc uuid;
begin
  if not private.has_role('reception','nurse','doctor') then raise exception 'ไม่มีสิทธิ์สร้างรหัสเชื่อม LINE'; end if;
  select clinic_id into pc from public.patients where id = p_patient;
  if pc is null then raise exception 'ไม่พบผู้ป่วย'; end if;
  delete from public.line_link_codes where expires_at < now() or used_at is not null;
  loop
    c := lpad((floor(random() * 1000000))::int::text, 6, '0');
    begin
      insert into public.line_link_codes (code, clinic_id, patient_id, is_proxy) values (c, pc, p_patient, p_proxy);
      return c;
    exception when unique_violation then
      -- try another number
    end;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Webhook side (service_role only). Each returns the reply text.
-- ---------------------------------------------------------------------
create function public.line_link(p_user text, p_code text, p_display text)
returns text
language plpgsql set search_path = '' as $$
declare k public.line_link_codes; p public.patients; fails int;
begin
  select count(*) into fails from private.line_link_failures
   where line_user_id = p_user and at > now() - interval '1 hour';
  if fails >= 5 then
    return 'ใส่รหัสผิดหลายครั้ง กรุณารอ 1 ชั่วโมง หรือขอรหัสใหม่ที่เคาน์เตอร์';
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

create function public.line_unlink_user(p_user text)
returns int
language plpgsql set search_path = '' as $$
declare n int;
begin
  with d as (delete from public.line_links where line_user_id = p_user returning clinic_id, patient_id)
  insert into public.audit_log (clinic_id, actor, action, table_name, patient_id)
  select clinic_id, 'LINE', 'line_unlink', 'line_links', patient_id from d;
  get diagnostics n = row_count;
  return n;
end $$;

create function public.line_status(p_user text)
returns text
language plpgsql set search_path = '' as $$
declare p record; v record; ap record; out text := ''; ahead int;
begin
  for p in select pt.* from public.line_links l join public.patients pt on pt.id = l.patient_id
           where l.line_user_id = p_user order by pt.full_name loop
    out := out || case when out = '' then '' else E'\n\n' end || p.full_name || ' (HN ' || p.hn || ')';

    for v in select * from public.visits
             where patient_id = p.id and visit_date = private.today() and status not in ('done','cancelled') loop
      -- same ordering as queue_today: ESI first, then time at this station
      select count(*) into ahead from public.visits o
       where o.clinic_id = v.clinic_id and o.visit_date = v.visit_date and o.status = v.status and o.id <> v.id
         and (coalesce(o.esi, 3), o.status_at) < (coalesce(v.esi, 3), v.status_at);
      out := out || E'\nวันนี้: คิว ' || v.queue_no || ' ' || case v.status
        when 'triage' then 'รอซักประวัติ' when 'doctor' then 'รอพบแพทย์'
        when 'pharmacy' then 'รอรับยา' when 'payment' then 'รอชำระเงิน' else v.status::text end
        || case when v.status in ('triage','doctor','pharmacy') then format(' (ก่อนหน้า %s คิว)', ahead) else '' end;
    end loop;

    select * into ap from public.appointments a
     where a.patient_id = p.id and a.status = 'booked' and a.appt_date >= private.today()
     order by a.appt_date, a.appt_time limit 1;
    if ap.id is not null then
      out := out || E'\nนัดถัดไป: ' || to_char(ap.appt_date, 'DD/MM/') || (extract(year from ap.appt_date)::int + 543)
          || ' ' || to_char(ap.appt_time, 'HH24:MI') || ' น.';
    else
      out := out || E'\nไม่มีนัดที่รออยู่';
    end if;
  end loop;
  if out = '' then
    return 'LINE นี้ยังไม่ได้เชื่อมกับข้อมูลผู้ป่วย ขอรหัส 6 หลักที่เคาน์เตอร์คลินิก แล้วส่งรหัสมาในแชทนี้';
  end if;
  return out;
end $$;

create function public.line_checkin(p_user text)
returns text
language plpgsql set search_path = '' as $$
declare a record; v public.visits; out text := ''; now_l timestamp := private.local_now(); n int := 0;
begin
  for a in
    select ap.*, p.full_name, pol.early_min, pol.grace_min
      from public.line_links l
      join public.patients p on p.id = l.patient_id
      join public.appointments ap on ap.patient_id = p.id
      join public.queue_policy pol on pol.clinic_id = ap.clinic_id
     where l.line_user_id = p_user and ap.appt_date = private.today() and ap.status = 'booked'
  loop
    n := n + 1;
    if now_l < a.appt_date + a.appt_time - make_interval(mins => a.early_min) then
      out := out || format(E'%s: นัด %s น. เช็คอินได้ตั้งแต่ %s น.\n', a.full_name, to_char(a.appt_time, 'HH24:MI'),
        to_char(a.appt_time - make_interval(mins => a.early_min), 'HH24:MI'));
    elsif now_l > a.appt_date + a.appt_time + make_interval(mins => a.grace_min) then
      out := out || format(E'%s: เลยเวลานัดแล้ว กรุณาติดต่อเคาน์เตอร์\n', a.full_name);
    else
      v := private.open_visit_core(a.patient_id, 'L');
      out := out || format(E'%s: เช็คอินแล้ว ได้คิว %s\n', a.full_name, v.queue_no);
    end if;
  end loop;
  if n = 0 then
    return 'วันนี้ไม่มีนัดที่รอเช็คอิน ถ้ามาตรวจโดยไม่มีนัด รับบัตรคิวที่ kiosk หรือเคาน์เตอร์';
  end if;
  return rtrim(out, E'\n');
end $$;

-- a free-text message from the patient side, kept for staff to read
create function public.line_inbound(p_user text, p_text text)
returns int
language plpgsql set search_path = '' as $$
declare n int;
begin
  insert into public.line_messages (clinic_id, patient_id, body, from_patient, send_status, sent_at)
  select l.clinic_id, l.patient_id, left(p_text, 2000), true, 'inbound', now()
    from public.line_links l where l.line_user_id = p_user;
  get diagnostics n = row_count;
  return n;
end $$;

-- Outbox: claim a batch (skip rows another sender holds)
create function public.line_claim(p_limit int default 50)
returns table (id bigint, body text, recipients text[])
language plpgsql set search_path = '' as $$
begin
  return query
  with c as (
    select m.id from public.line_messages m
     where not m.from_patient
       and (m.send_status = 'pending' or (m.send_status = 'sending' and m.claimed_at < now() - interval '5 minutes'))
     order by m.created_at
     limit p_limit
     for update skip locked),
  u as (
    update public.line_messages m set send_status = 'sending', claimed_at = now(), attempts = m.attempts + 1
      from c where m.id = c.id
    returning m.id, m.body, m.patient_id)
  select u.id, u.body,
         coalesce((select array_agg(distinct l.line_user_id) from public.line_links l where l.patient_id = u.patient_id), '{}')
    from u;
end $$;

create function public.line_mark(p_id bigint, p_status text, p_error text default null)
returns void
language plpgsql set search_path = '' as $$
begin
  update public.line_messages m
     set send_status = case when p_status = 'retry' and m.attempts >= 5 then 'failed'
                            when p_status = 'retry' then 'pending' else p_status end,
         sent_at = case when p_status = 'sent' then now() else m.sent_at end,
         last_error = p_error
   where m.id = p_id;
end $$;

-- Wake the line-send function right after messages are queued.
-- URL and key are per-project settings, not in the repo:
--   insert into private.app_settings values
--     ('line_send_url', 'https://<ref>.supabase.co/functions/v1/line-send'),
--     ('line_send_key', '<legacy anon key>');
create table private.app_settings (key text primary key, value text not null);

create function private.kick_line_sender() returns void
language plpgsql security definer set search_path = '' as $$
declare u text; k text;
begin
  select value into u from private.app_settings where key = 'line_send_url';
  select value into k from private.app_settings where key = 'line_send_key';
  if u is null or k is null or to_regnamespace('net') is null then return; end if;
  execute 'select net.http_post(url := $1, headers := $2, body := $3, timeout_milliseconds := 5000)'
    using u, jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || k, 'apikey', k), '{}'::jsonb;
end $$;

create function private.line_messages_kick() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.kick_line_sender();
  return null;
end $$;
create trigger line_messages_kick after insert on public.line_messages
  for each statement execute function private.line_messages_kick();

-- ---------------------------------------------------------------------
-- RLS and grants
-- ---------------------------------------------------------------------
alter table public.line_links enable row level security;
alter table public.line_link_codes enable row level security;
alter table private.line_link_failures enable row level security;
alter table private.app_settings enable row level security;

create policy "staff read own clinic" on public.line_links for select to authenticated
  using (clinic_id = (select private.my_clinic()));
create policy "front staff unlink" on public.line_links for delete to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.has_role('reception','nurse','doctor')));
create policy "staff read own clinic" on public.line_link_codes for select to authenticated
  using (clinic_id = (select private.my_clinic()));
create policy "front staff create codes" on public.line_link_codes for insert to authenticated
  with check (clinic_id = (select private.my_clinic()) and (select private.has_role('reception','nurse','doctor')));
create policy "front staff clear codes" on public.line_link_codes for delete to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.has_role('reception','nurse','doctor')));
-- staff reply to patients through the same outbox
create policy "staff message patients" on public.line_messages for insert to authenticated
  with check (clinic_id = (select private.my_clinic()) and not from_patient and send_status = 'pending'
              and (select private.has_role('reception','nurse','doctor','pharmacist','cashier')));

revoke all on public.line_links, public.line_link_codes from anon;
grant select, delete on public.line_links to authenticated;
grant select, insert, delete on public.line_link_codes to authenticated;

revoke all on function public.line_new_code(uuid, boolean) from public, anon;
grant execute on function public.line_new_code(uuid, boolean) to authenticated;
revoke all on function private.open_visit_core(uuid, public.queue_channel) from public;
grant execute on function private.open_visit_core(uuid, public.queue_channel) to authenticated;
revoke all on function private.kick_line_sender(), private.line_messages_kick(), private.sync_line_name() from public;

do $$
declare f text;
begin
  foreach f in array array['public.line_link(text,text,text)', 'public.line_unlink_user(text)',
    'public.line_status(text)', 'public.line_checkin(text)', 'public.line_inbound(text,text)',
    'public.line_claim(int)', 'public.line_mark(bigint,text,text)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function %s to service_role', f);
    end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant usage on schema private to service_role;
    grant select, insert on private.line_link_failures to service_role;
    -- already true on Supabase; spelled out for other Postgres setups
    grant select, insert, update, delete on all tables in schema public to service_role;
    grant usage, select on all sequences in schema public to service_role;
    grant execute on function private.open_visit_core(uuid, public.queue_channel), private.today(), private.local_now(),
      private.notify(uuid, text) to service_role;
  end if;
end $$;

-- Retry sweep every minute (messages that failed or were queued while the function was cold)
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('line-send-sweep', '* * * * *',
      $job$select private.kick_line_sender() where exists (select 1 from public.line_messages where send_status in ('pending','sending'))$job$);
  end if;
end $$;
