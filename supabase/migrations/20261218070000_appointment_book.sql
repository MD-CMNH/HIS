-- =====================================================================
-- Appointment book
--   * opening hours per weekday (split shifts allowed) and closed dates
--   * reason / note / patient confirmation on appointments
--   * one slot calculation shared by the guard, the staff app and LINE
--   * reschedule as one step (one message to the patient, not two)
--   * reminder the evening before, with confirm / move / cancel by LINE
--   * LINE self-service booking (public.line_appt, service_role only)
-- =====================================================================

-- ---------------------------------------------------------------------
-- Opening hours and closed dates
-- ---------------------------------------------------------------------
-- Rows per weekday (0 = Sunday). Several rows on one day = split shifts.
-- A clinic with no rows at all opens every day with queue_policy's
-- open_time / close_time; once any row exists, a weekday without a row
-- is closed.
create table public.clinic_hours (
  id         bigint generated always as identity primary key,
  clinic_id  uuid not null default private.my_clinic() references public.clinics(id),
  dow        smallint not null check (dow between 0 and 6),
  open_time  time not null,
  close_time time not null,
  check (close_time > open_time),
  unique (clinic_id, dow, open_time)
);

create table public.clinic_closures (
  id         bigint generated always as identity primary key,
  clinic_id  uuid not null default private.my_clinic() references public.clinics(id),
  day        date not null,
  reason     text not null check (length(btrim(reason)) between 1 and 200),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (clinic_id, day)
);

alter table public.queue_policy
  add column line_book_days int not null default 30 check (line_book_days between 1 and 180);

-- reason and note stay inside the clinic: they are never put in a LINE message
alter table public.appointments
  add column reason        text check (length(reason) <= 200),
  add column note          text check (length(note) <= 1000),
  add column confirmed_at  timestamptz,
  add column day_reminded  boolean not null default false,
  add column cancel_reason text check (length(cancel_reason) <= 200),
  add column rescheduled_to uuid references public.appointments(id);
create index appointments_rescheduled_idx on public.appointments(rescheduled_to);
create index appointments_patient_idx on public.appointments(patient_id, appt_date);

-- ---------------------------------------------------------------------
-- Slots
-- ---------------------------------------------------------------------
create function private.day_periods(p_clinic uuid, p_date date)
returns table (open_time time, close_time time)
language sql stable security definer set search_path = '' as $$
  select h.open_time, h.close_time from public.clinic_hours h
   where h.clinic_id = p_clinic and h.dow = extract(dow from p_date)
  union all
  select q.open_time, q.close_time from public.queue_policy q
   where q.clinic_id = p_clinic
     and not exists (select 1 from public.clinic_hours h where h.clinic_id = p_clinic)
$$;

-- Every bookable start time of a day with its capacity and bookings so far.
-- No rows on a closed date or a weekday without opening hours.
create function private.day_slots(p_clinic uuid, p_date date)
returns table (t time, cap int, used int)
language sql stable security definer set search_path = '' as $$
  with pol as (select * from public.queue_policy where clinic_id = p_clinic),
  s as (
    select distinct (p.open_time + make_interval(mins => g * pol.slot_min))::time as t
      from pol
      cross join private.day_periods(p_clinic, p_date) p
      cross join lateral generate_series(0,
        ceil(extract(epoch from (p.close_time - p.open_time)) / 60 / pol.slot_min)::int - 1) g
     where not exists (select 1 from public.clinic_closures c where c.clinic_id = p_clinic and c.day = p_date))
  select s.t, pol.cap,
         (select count(*)::int from public.appointments a
           where a.clinic_id = p_clinic and a.appt_date = p_date and a.appt_time = s.t
             and a.status in ('booked','checked'))
    from s cross join pol
   order by s.t
$$;

-- Thai short date for messages and LINE buttons, e.g. "ส. 19 ธ.ค. 69"
create function private.th_date(d date) returns text
language sql immutable set search_path = '' as $$
  select (array['อา.','จ.','อ.','พ.','พฤ.','ศ.','ส.'])[extract(dow from d)::int + 1] || ' '
      || extract(day from d)::int || ' '
      || (array['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.','ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'])[extract(month from d)::int]
      || ' ' || lpad(((extract(year from d)::int + 543) % 100)::text, 2, '0')
$$;

-- ---------------------------------------------------------------------
-- Guard (replaces the clinic_core version)
-- ---------------------------------------------------------------------
-- Inside reschedule / LINE booking the caller sends one combined message,
-- so the per-row messages are skipped while his.quiet = 'on'.
create or replace function private.appointments_guard() returns trigger
language plpgsql set search_path = '' as $$
declare pol public.queue_policy; used int; closed text; quiet boolean := coalesce(current_setting('his.quiet', true), '') = 'on';
begin
  if tg_op = 'UPDATE' then
    if (new.patient_id, new.appt_date, new.appt_time, new.clinic_id, new.via)
       is distinct from (old.patient_id, old.appt_date, old.appt_time, old.clinic_id, old.via) then
      raise exception 'แก้วันเวลานัดตรง ๆ ไม่ได้ ให้ใช้ "เลื่อนนัด"';
    end if;
    if new.status is distinct from old.status and old.status <> 'booked' then
      raise exception 'นัดนี้ปิดไปแล้ว (%)', old.status;
    end if;
    if new.status = 'cancelled' and old.status = 'booked' and not quiet then
      perform private.notify(new.patient_id, format('ยกเลิกนัด %s เวลา %s น. แล้ว',
        private.th_date(new.appt_date), to_char(new.appt_time, 'HH24:MI')));
    end if;
    return new;
  end if;

  new.clinic_id := (select clinic_id from public.patients where id = new.patient_id);
  new.status := 'booked';
  select * into pol from public.queue_policy where clinic_id = new.clinic_id;
  if pol.clinic_id is null then raise exception 'ยังไม่ได้ตั้งนโยบายคิวของคลินิก'; end if;
  select reason into closed from public.clinic_closures where clinic_id = new.clinic_id and day = new.appt_date;
  if closed is not null then
    raise exception 'คลินิกปิดวันที่ % (%)', private.th_date(new.appt_date), closed;
  end if;
  if not exists (select 1 from private.day_slots(new.clinic_id, new.appt_date) s where s.t = new.appt_time) then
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
  if exists (select 1 from public.appointments where patient_id = new.patient_id
             and appt_date = new.appt_date and status = 'booked') then
    raise exception 'ผู้ป่วยมีนัดวันนั้นอยู่แล้ว ให้เลื่อนนัดเดิมแทน';
  end if;

  if not quiet then
    perform private.notify(new.patient_id, format(
      'นัดหมาย %s เวลา %s น. เมื่อมาถึงคลินิกกด "เช็คอิน" ได้ตั้งแต่ %s นาทีก่อนเวลานัด ถ้าเลยเวลานัดเกิน %s นาที ระบบจะคืนคิว',
      private.th_date(new.appt_date), to_char(new.appt_time, 'HH24:MI'), pol.early_min, pol.grace_min));
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------
-- Staff functions (SECURITY INVOKER: the caller's RLS applies)
-- ---------------------------------------------------------------------
create function public.appt_day(p_date date)
returns jsonb
language plpgsql stable set search_path = '' as $$
declare c uuid := private.my_clinic(); pol public.queue_policy; closed text;
begin
  if c is null then raise exception 'ไม่มีสิทธิ์'; end if;
  select * into pol from public.queue_policy where clinic_id = c;
  select reason into closed from public.clinic_closures where clinic_id = c and day = p_date;
  return jsonb_build_object(
    'date', p_date, 'closed', closed, 'cap', pol.cap, 'slot_min', pol.slot_min,
    'slots', coalesce((select jsonb_agg(jsonb_build_object(
                'time', to_char(s.t, 'HH24:MI'), 'used', s.used, 'cap', s.cap,
                'past', p_date + s.t < private.local_now()) order by s.t)
              from private.day_slots(c, p_date) s), '[]'::jsonb));
end $$;

create function public.appt_calendar(p_from date, p_days int default 7)
returns table (day date, closed text, booked int, capacity int)
language plpgsql stable set search_path = '' as $$
declare c uuid := private.my_clinic();
begin
  if c is null then raise exception 'ไม่มีสิทธิ์'; end if;
  return query
  select g::date,
         (select x.reason from public.clinic_closures x where x.clinic_id = c and x.day = g::date),
         coalesce((select sum(s.used)::int from private.day_slots(c, g::date) s), 0),
         coalesce((select sum(s.cap)::int from private.day_slots(c, g::date) s), 0)
    from generate_series(p_from, p_from + (least(greatest(p_days, 1), 62) - 1), interval '1 day') g;
end $$;

-- reschedule_core announces the move by push; a LINE-initiated move
-- already gets the same text as its reply, so skip the push there
create function private.reschedule_core(p_id uuid, p_date date, p_time time)
returns public.appointments
language plpgsql set search_path = '' as $$
declare a public.appointments; n public.appointments; outer_quiet boolean := coalesce(current_setting('his.quiet', true), '') = 'on';
begin
  select * into a from public.appointments where id = p_id for update;
  if a.id is null then raise exception 'ไม่พบนัด'; end if;
  if a.status <> 'booked' then raise exception 'นัดนี้ไม่ได้รอผู้ป่วยมาแล้ว เลื่อนไม่ได้'; end if;
  if (a.appt_date, a.appt_time) = (p_date, p_time) then raise exception 'เป็นวันเวลาเดิม'; end if;

  perform set_config('his.quiet', 'on', true);
  update public.appointments set status = 'cancelled', cancel_reason = 'เลื่อนนัด' where id = a.id;
  insert into public.appointments (clinic_id, patient_id, appt_date, appt_time, via, reason, note, created_by)
  values (a.clinic_id, a.patient_id, p_date, p_time, a.via, a.reason, a.note, coalesce(coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                   nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid, a.created_by))
  returning * into n;
  update public.appointments set rescheduled_to = n.id where id = a.id;
  perform set_config('his.quiet', case when outer_quiet then 'on' else 'off' end, true);

  if not outer_quiet then
    perform private.notify(a.patient_id, format('เลื่อนนัดจาก %s %s น. เป็น %s เวลา %s น. แล้ว',
      private.th_date(a.appt_date), to_char(a.appt_time, 'HH24:MI'), private.th_date(p_date), to_char(p_time, 'HH24:MI')));
  end if;
  return n;
end $$;

create function public.reschedule_appointment(p_id uuid, p_date date, p_time time)
returns public.appointments
language plpgsql set search_path = '' as $$
begin
  if not private.has_role('reception','nurse','doctor') then raise exception 'ไม่มีสิทธิ์เลื่อนนัด'; end if;
  return private.reschedule_core(p_id, p_date, p_time);
end $$;

-- booking is no longer reception-only: doctors and nurses book follow-ups
drop policy "reception books" on public.appointments;
drop policy "reception updates bookings" on public.appointments;
create policy "front staff book" on public.appointments for insert to authenticated
  with check (clinic_id = (select private.my_clinic()) and (select private.has_role('reception','nurse','doctor')));
create policy "front staff update bookings" on public.appointments for update to authenticated
  using (clinic_id = (select private.my_clinic()) and (select private.has_role('reception','nurse','doctor')))
  with check (clinic_id = (select private.my_clinic()));

-- ---------------------------------------------------------------------
-- Reminder the evening before (18:00 Bangkok)
-- ---------------------------------------------------------------------
create function private.remind_tomorrow() returns int
language plpgsql security definer set search_path = '' as $$
declare a record; n int := 0;
begin
  for a in
    with u as (
      update public.appointments ap set day_reminded = true
       where ap.status = 'booked' and not ap.day_reminded and ap.appt_date = private.today() + 1
      returning ap.*)
    select * from u order by appt_time
  loop
    perform private.notify(a.patient_id, format(
      'เตือนนัดพรุ่งนี้ %s เวลา %s น.%s',
      private.th_date(a.appt_date), to_char(a.appt_time, 'HH24:MI'),
      case when a.confirmed_at is null
        then E'\nกด "ยืนยันนัด" ถ้ามาได้ หรือ "เลื่อนนัด" / "ยกเลิกนัด" ถ้ามาไม่ได้' else '' end));
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------
-- LINE self-service: one entry point, called by the line-webhook function.
-- p_args comes from a typed command or a quick-reply postback:
--   a = book | move | cancel | confirm | noop
--   p = patient id, x = appointment id, d = date, per = am|pm|eve, t = time, ok = 1
-- Returns {text, options: [{label, data}]}; options become quick-reply
-- buttons whose data is sent back as the next p_args.
-- ---------------------------------------------------------------------
create function private.line_opt(label text, data text) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('label', left(label, 20), 'data', data)
$$;

create function public.line_appt(p_user text, p_args jsonb)
returns jsonb
language plpgsql set search_path = '' as $$
declare
  act text := coalesce(p_args->>'a', '');
  pid uuid; aid uuid; d date; t time; per text := p_args->>'per';
  pt public.patients; ap public.appointments; pol public.queue_policy; n public.appointments;
  base text; opts jsonb := '[]'; r record; cnt int; free time[]; now_l timestamp := private.local_now();
  not_linked constant text := 'LINE นี้ยังไม่ได้เชื่อมกับข้อมูลผู้ป่วย ขอรหัส 6 หลักที่เคาน์เตอร์คลินิก แล้วส่งรหัสมาในแชทนี้';
begin
  if not exists (select 1 from public.line_links where line_user_id = p_user) then
    return jsonb_build_object('text', not_linked);
  end if;
  begin
    pid := nullif(p_args->>'p', '')::uuid;
    aid := nullif(p_args->>'x', '')::uuid;
    d := nullif(p_args->>'d', '')::date;
    t := nullif(p_args->>'t', '')::time;
  exception when others then
    return jsonb_build_object('text', 'ข้อมูลไม่ถูกต้อง กรุณาเริ่มใหม่');
  end;

  if act = 'noop' then return jsonb_build_object('text', 'รับทราบ นัดเดิมยังอยู่'); end if;

  -- ---------------- confirm ----------------
  if act = 'confirm' then
    with u as (
      update public.appointments a set confirmed_at = now()
        from public.line_links l
       where l.line_user_id = p_user and a.patient_id = l.patient_id and a.status = 'booked'
         and a.appt_date between private.today() and private.today() + 2
      returning a.*)
    select string_agg(format('%s เวลา %s น.', private.th_date(u.appt_date), to_char(u.appt_time, 'HH24:MI')), E'\n'
                      order by u.appt_date, u.appt_time) into base from u;
    return jsonb_build_object('text', coalesce(E'ยืนยันนัดแล้ว ขอบคุณค่ะ\n' || base, 'ไม่มีนัดในอีก 2 วันข้างหน้าที่ต้องยืนยัน'));
  end if;

  if act not in ('book','move','cancel') then
    return jsonb_build_object('text', 'ไม่รู้จักคำสั่งนี้ พิมพ์ "ช่วยเหลือ" เพื่อดูเมนู');
  end if;

  -- ---------------- which appointment (move / cancel) ----------------
  if act in ('move','cancel') then
    if aid is null then
      for r in
        select a.id, a.appt_date, a.appt_time, p.full_name,
               count(*) over () as total,
               (select count(*) from public.line_links l2 where l2.line_user_id = p_user) as people
          from public.line_links l join public.patients p on p.id = l.patient_id
          join public.appointments a on a.patient_id = p.id
         where l.line_user_id = p_user and a.status = 'booked' and a.appt_date + a.appt_time > now_l
         order by a.appt_date, a.appt_time limit 12
      loop
        cnt := r.total;
        if r.total = 1 then aid := r.id; exit; end if;
        opts := opts || private.line_opt(
          private.th_date(r.appt_date) || ' ' || to_char(r.appt_time, 'HH24:MI')
            || case when r.people > 1 then ' ' || split_part(r.full_name, ' ', 1) else '' end,
          'a=' || act || '&x=' || r.id);
      end loop;
      if cnt is null then return jsonb_build_object('text', 'ไม่มีนัดที่รออยู่ พิมพ์ "จองนัด" เพื่อนัดใหม่'); end if;
      if aid is null then
        return jsonb_build_object('text', case act when 'move' then 'เลือกนัดที่ต้องการเลื่อน' else 'เลือกนัดที่ต้องการยกเลิก' end,
                                  'options', opts);
      end if;
    end if;

    select a.* into ap from public.appointments a
      join public.line_links l on l.patient_id = a.patient_id and l.line_user_id = p_user
     where a.id = aid;
    if ap.id is null then return jsonb_build_object('text', 'ไม่พบนัดนี้'); end if;
    if ap.status <> 'booked' or ap.appt_date + ap.appt_time <= now_l then
      return jsonb_build_object('text', 'นัดนี้ปิดไปแล้ว พิมพ์ "นัดของฉัน" เพื่อดูนัดปัจจุบัน');
    end if;
    pid := ap.patient_id;

    if act = 'cancel' then
      if coalesce(p_args->>'ok', '') <> '1' then
        return jsonb_build_object(
          'text', format('ยกเลิกนัด %s เวลา %s น. ใช่ไหม', private.th_date(ap.appt_date), to_char(ap.appt_time, 'HH24:MI')),
          'options', jsonb_build_array(private.line_opt('ยืนยันยกเลิก', 'a=cancel&x=' || ap.id || '&ok=1'),
                                       private.line_opt('ไม่ยกเลิก', 'a=noop')));
      end if;
      perform set_config('his.quiet', 'on', true);
      update public.appointments set status = 'cancelled', cancel_reason = 'ผู้ป่วยยกเลิกทาง LINE' where id = ap.id;
      perform set_config('his.quiet', 'off', true);
      return jsonb_build_object('text', format('ยกเลิกนัด %s เวลา %s น. แล้ว ถ้าต้องการนัดใหม่ พิมพ์ "จองนัด"',
        private.th_date(ap.appt_date), to_char(ap.appt_time, 'HH24:MI')));
    end if;
    base := 'a=move&x=' || ap.id;
  end if;

  -- ---------------- which patient (book) ----------------
  if act = 'book' then
    if pid is null then
      for r in select p.id, p.full_name, count(*) over () as total
                 from public.line_links l join public.patients p on p.id = l.patient_id
                where l.line_user_id = p_user order by p.full_name limit 12 loop
        if r.total = 1 then pid := r.id; exit; end if;
        opts := opts || private.line_opt(r.full_name, 'a=book&p=' || r.id);
      end loop;
      if pid is null then return jsonb_build_object('text', 'จองนัดให้ใคร', 'options', opts); end if;
    end if;
    if not exists (select 1 from public.line_links where line_user_id = p_user and patient_id = pid) then
      return jsonb_build_object('text', 'ไม่พบผู้ป่วยนี้');
    end if;
    if (select count(*) from public.appointments a where a.patient_id = pid and a.status = 'booked'
          and a.appt_date + a.appt_time > now_l) >= 3 then
      return jsonb_build_object('text', 'มีนัดที่รออยู่ 3 นัดแล้ว ต้องการเปลี่ยน พิมพ์ "เลื่อนนัด" หรือ "ยกเลิกนัด"');
    end if;
    base := 'a=book&p=' || pid;
  end if;

  select * into pt from public.patients where id = pid;
  select * into pol from public.queue_policy where clinic_id = pt.clinic_id;

  -- ---------------- which day ----------------
  if d is null then
    for r in
      select g::date as day
        from generate_series(private.today(), private.today() + pol.line_book_days, interval '1 day') g
       where exists (select 1 from private.day_slots(pt.clinic_id, g::date) s
                      where s.used < s.cap and g::date + s.t > now_l + interval '30 minutes')
         and not exists (select 1 from public.appointments a where a.patient_id = pid and a.appt_date = g::date
                          and a.status = 'booked' and a.id is distinct from aid)
       order by 1 limit 12
    loop
      opts := opts || private.line_opt(private.th_date(r.day), base || '&d=' || r.day);
    end loop;
    if jsonb_array_length(opts) = 0 then
      return jsonb_build_object('text', format('ใน %s วันข้างหน้าไม่มีรอบว่าง กรุณาโทรติดต่อคลินิก', pol.line_book_days));
    end if;
    return jsonb_build_object('text', case when act = 'move'
      then format('เลื่อนนัด %s %s น. ไปวันไหน', private.th_date(ap.appt_date), to_char(ap.appt_time, 'HH24:MI'))
      else format('จองนัดให้ %s เลือกวัน', pt.full_name) end, 'options', opts);
  end if;
  if d < private.today() or d > private.today() + pol.line_book_days then
    return jsonb_build_object('text', 'วันนี้จองผ่าน LINE ไม่ได้ กรุณาเลือกวันใหม่');
  end if;

  -- ---------------- which time ----------------
  if t is null then
    select coalesce(array_agg(s.t order by s.t), '{}') into free from private.day_slots(pt.clinic_id, d) s
     where s.used < s.cap and d + s.t > now_l + interval '30 minutes'
       and (per is null or (per = 'am' and s.t < '12:00') or (per = 'pm' and s.t >= '12:00' and s.t < '17:00')
            or (per = 'eve' and s.t >= '17:00'));
    cnt := cardinality(free);
    if cnt = 0 then
      return jsonb_build_object('text', format('%s เต็มแล้ว พิมพ์ "%s" เพื่อเลือกวันใหม่', private.th_date(d),
        case act when 'move' then 'เลื่อนนัด' else 'จองนัด' end));
    end if;
    if cnt > 13 and per is null then
      for r in select x.per, x.label, count(*) as n from (
                 select case when f < '12:00' then 'am' when f < '17:00' then 'pm' else 'eve' end as per,
                        case when f < '12:00' then 'เช้า' when f < '17:00' then 'บ่าย' else 'เย็น' end as label,
                        case when f < '12:00' then 1 when f < '17:00' then 2 else 3 end as o
                   from unnest(free) f) x
               group by x.per, x.label, x.o order by x.o loop
        opts := opts || private.line_opt(format('%s (ว่าง %s รอบ)', r.label, r.n), base || '&d=' || d || '&per=' || r.per);
      end loop;
      return jsonb_build_object('text', private.th_date(d) || ' ช่วงไหนสะดวก', 'options', opts);
    end if;
    for r in select f from unnest(free) f order by 1 limit 13 loop
      opts := opts || private.line_opt(to_char(r.f, 'HH24:MI') || ' น.', base || '&d=' || d || '&t=' || to_char(r.f, 'HH24:MI'));
    end loop;
    return jsonb_build_object('text', private.th_date(d) || ' เลือกเวลา', 'options', opts);
  end if;

  -- ---------------- book or move ----------------
  begin
    perform set_config('his.quiet', 'on', true);
    if act = 'move' then
      n := private.reschedule_core(ap.id, d, t);  -- quiet: the reply below tells the patient
    else
      insert into public.appointments (clinic_id, patient_id, appt_date, appt_time, via, created_by)
      values (pt.clinic_id, pid, d, t, 'L', null) returning * into n;
    end if;
    perform set_config('his.quiet', 'off', true);
  exception when others then
    return jsonb_build_object('text', 'จองไม่สำเร็จ: ' || sqlerrm || E'\nลองเลือกเวลาอื่น',
      'options', jsonb_build_array(private.line_opt('เลือกเวลาใหม่', base || '&d=' || d)));
  end;
  return jsonb_build_object('text', format(
    E'%s แล้ว\n%s\n%s เวลา %s น.\nเมื่อมาถึงคลินิกกด "เช็คอิน" ได้ตั้งแต่ %s นาทีก่อนเวลานัด',
    case act when 'move' then 'เลื่อนนัด' else 'จองนัด' end, pt.full_name,
    private.th_date(n.appt_date), to_char(n.appt_time, 'HH24:MI'), pol.early_min));
end $$;

-- ---------------------------------------------------------------------
-- RLS, audit, grants
-- ---------------------------------------------------------------------
alter table public.clinic_hours enable row level security;
alter table public.clinic_closures enable row level security;

create policy "staff read own clinic" on public.clinic_hours for select to authenticated
  using (clinic_id = (select private.my_clinic()));
create policy "staff read own clinic" on public.clinic_closures for select to authenticated
  using (clinic_id = (select private.my_clinic()));
do $$
declare t text;
begin
  foreach t in array array['clinic_hours','clinic_closures'] loop
    execute format('create policy "admin adds" on public.%I for insert to authenticated
      with check (clinic_id = (select private.my_clinic()) and (select private.has_role(''admin'')))', t);
    execute format('create policy "admin edits" on public.%I for update to authenticated
      using (clinic_id = (select private.my_clinic()) and (select private.has_role(''admin'')))
      with check (clinic_id = (select private.my_clinic()))', t);
    execute format('create policy "admin removes" on public.%I for delete to authenticated
      using (clinic_id = (select private.my_clinic()) and (select private.has_role(''admin'')))', t);
  end loop;
end $$;

create trigger audit_clinic_hours after insert or update or delete on public.clinic_hours
  for each row execute function private.audit_row();
create trigger audit_clinic_closures after insert or update or delete on public.clinic_closures
  for each row execute function private.audit_row();

revoke all on public.clinic_hours, public.clinic_closures from anon;
grant select, insert, update, delete on public.clinic_hours, public.clinic_closures to authenticated;
grant usage on sequence public.clinic_hours_id_seq, public.clinic_closures_id_seq to authenticated;

revoke all on function private.day_periods(uuid, date), private.day_slots(uuid, date), private.th_date(date),
  private.reschedule_core(uuid, date, time), private.remind_tomorrow(), private.line_opt(text, text) from public;
grant execute on function private.day_slots(uuid, date), private.th_date(date),
  private.reschedule_core(uuid, date, time) to authenticated;

revoke all on function public.appt_day(date), public.appt_calendar(date, int),
  public.reschedule_appointment(uuid, date, time), public.line_appt(text, jsonb) from public, anon;
grant execute on function public.appt_day(date), public.appt_calendar(date, int),
  public.reschedule_appointment(uuid, date, time) to authenticated;
revoke all on function public.line_appt(text, jsonb) from authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.line_appt(text, jsonb) to service_role;
    grant execute on function private.day_slots(uuid, date), private.th_date(date), private.reschedule_core(uuid, date, time),
      private.line_opt(text, text), private.day_periods(uuid, date) to service_role;
    grant select, insert, update, delete on public.clinic_hours, public.clinic_closures to service_role;
  end if;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('appt-day-before', '0 11 * * *', 'select private.remind_tomorrow()');  -- 18:00 Bangkok
  end if;
end $$;
