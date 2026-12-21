-- LINE: buttons on appointment cards, a LIFF booking calendar, and the
-- settings both need.
--   * line_messages.appointment_id: a card about an appointment gets
--     "ยืนยัน / เลื่อนนัด / ยกเลิกนัด" buttons. They are decided when the
--     message is sent (line_claim), so a card for an appointment that was
--     already confirmed, moved or cancelled goes out without them.
--   * private.app_settings 'liff_id': the LIFF app of the booking calendar
--     (set by an admin in the app). Without it, booking stays in the chat.
--   * line_liff: what the calendar page shows for a LINE user, and booking
--     from it. Called by the line-liff Edge Function after it has verified
--     the LINE ID token, so p_user is the verified LINE user id.

alter table public.line_messages add column appointment_id uuid;
comment on column public.line_messages.appointment_id is
  'Appointment this card is about; adds confirm/move/cancel buttons. No FK: the row is queued inside the appointment insert trigger.';

-- ---------------------------------------------------------------------
-- LIFF settings
-- ---------------------------------------------------------------------
create function private.liff_id() returns text
language sql stable security definer set search_path = '' as $$
  select value from private.app_settings where key = 'liff_id'
$$;

-- {label, uri} opening the calendar, or null when no LIFF app is set
create function private.liff_link(p_label text, p_query text default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('label', left(p_label, 20),
           'uri', 'https://liff.line.me/' || s.value || coalesce('?' || p_query, ''))
    from private.app_settings s where s.key = 'liff_id' and s.value <> ''
$$;

-- admin: read / set the LIFF ID (format from LINE Developers: <channel id>-<8 chars>)
create function private.line_liff_setting(p_value text) returns text
language plpgsql security definer set search_path = '' as $$
begin
  perform private.need_role('ไม่มีสิทธิ์ตั้งค่า LINE (เฉพาะผู้ดูแลระบบ)', 'admin');
  if p_value is not null then
    p_value := trim(p_value);
    if p_value = '' then
      delete from private.app_settings where key = 'liff_id';
    elsif p_value !~ '^\d{6,12}-[A-Za-z0-9]{6,12}$' then
      raise exception 'LIFF ID ไม่ถูกรูปแบบ (เช่น 2001234567-AbCdEfGh)';
    else
      insert into private.app_settings (key, value) values ('liff_id', p_value)
      on conflict (key) do update set value = excluded.value;
    end if;
    insert into public.audit_log (clinic_id, actor, action, table_name, detail)
    values (private.my_clinic(), (select auth.uid())::text, 'liff_setting', 'app_settings', jsonb_build_object('liff_id', nullif(p_value, '')));
  end if;
  return private.liff_id();
end $$;

-- for the line-liff Edge Function (service_role): which LIFF app's tokens to accept
create function public.line_liff_config() returns text
language sql stable set search_path = '' as $$ select private.liff_id() $$;

create function public.line_liff_setting(p_value text default null) returns text
language sql set search_path = '' as $$ select private.line_liff_setting(p_value) $$;

-- ---------------------------------------------------------------------
-- Cards with buttons
-- ---------------------------------------------------------------------
create function private.notify_appt(p_appt uuid, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.line_messages (clinic_id, patient_id, body, appointment_id)
  select p.clinic_id, p.id, p_body, a.id
    from public.appointments a join public.patients p on p.id = a.patient_id
   where a.id = p_appt and p.line_name is not null
     and ((select auth.uid()) is null or p.clinic_id = private.my_clinic());
end $$;

-- buttons for a card, decided at send time
create function private.appt_buttons(p_appt uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_array()
    || case when a.confirmed_at is null and a.appt_date <= private.today() + 2
         then jsonb_build_array(jsonb_build_object('label', 'ยืนยันมาตามนัด', 'data', 'a=confirm&x=' || a.id, 'style', 'primary'))
         else '[]'::jsonb end
    || jsonb_build_array(coalesce(private.liff_link('เลื่อนนัด', 'x=' || a.id),
                                  jsonb_build_object('label', 'เลื่อนนัด', 'data', 'a=move&x=' || a.id)))
    || jsonb_build_array(jsonb_build_object('label', 'ยกเลิกนัด', 'data', 'a=cancel&x=' || a.id))
    from public.appointments a
   where a.id = p_appt and a.status = 'booked' and a.appt_date + a.appt_time > private.local_now()
$$;

drop function public.line_claim(int);
create function public.line_claim(p_limit int default 50)
returns table (id bigint, body text, recipients text[], buttons jsonb)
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
    returning m.id, m.body, m.patient_id, m.appointment_id)
  select u.id, u.body,
         coalesce((select array_agg(distinct l.line_user_id) from public.line_links l where l.patient_id = u.patient_id), '{}'),
         case when u.appointment_id is not null then private.appt_buttons(u.appointment_id) end
    from u;
end $$;

-- evening reminder: the buttons replace "type ยืนยันนัด"
create or replace function private.remind_tomorrow() returns int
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
    perform private.notify_appt(a.id, format(
      'เตือนนัดพรุ่งนี้ %s เวลา %s น.%s',
      private.th_date(a.appt_date), to_char(a.appt_time, 'HH24:MI'),
      case when a.confirmed_at is null
        then E'\nมาได้ กด "ยืนยันมาตามนัด" มาไม่ได้ กด "เลื่อนนัด" หรือ "ยกเลิกนัด"' else '' end));
    n := n + 1;
  end loop;
  return n;
end $$;

-- the booking card from the counter also carries move / cancel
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
    -- the row is not stored yet; the card's buttons are decided when it is sent
    insert into public.line_messages (clinic_id, patient_id, body, appointment_id)
    select p.clinic_id, p.id, format(
      'นัดหมาย %s เวลา %s น. เมื่อมาถึงคลินิกกด "เช็คอิน" ได้ตั้งแต่ %s นาทีก่อนเวลานัด ถ้าเลยเวลานัดเกิน %s นาที ระบบจะคืนคิว',
      private.th_date(new.appt_date), to_char(new.appt_time, 'HH24:MI'), pol.early_min, pol.grace_min), new.id
      from public.patients p
     where p.id = new.patient_id and p.line_name is not null
       and ((select auth.uid()) is null or p.clinic_id = private.my_clinic());
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------
-- LINE self-service: typed confirm of one appointment (x) and a calendar link
-- ---------------------------------------------------------------------
create or replace function public.line_appt(p_user text, p_args jsonb)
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
  if act = 'confirm' and aid is not null then
    -- from the button on a reminder card: that one appointment only
    update public.appointments a set confirmed_at = coalesce(a.confirmed_at, now())
      from public.line_links l
     where l.line_user_id = p_user and a.patient_id = l.patient_id and a.id = aid
       and a.status = 'booked' and a.appt_date + a.appt_time > now_l
    returning a.* into ap;
    if ap.id is null then return jsonb_build_object('text', 'นัดนี้ปิดไปแล้ว พิมพ์ "นัดของฉัน" เพื่อดูนัดปัจจุบัน'); end if;
    return jsonb_build_object('text', format(E'ยืนยันนัดแล้ว ขอบคุณค่ะ\n%s เวลา %s น.',
      private.th_date(ap.appt_date), to_char(ap.appt_time, 'HH24:MI')));
  end if;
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
      else format('จองนัดให้ %s เลือกวัน', pt.full_name) end, 'options', opts)
      || jsonb_strip_nulls(jsonb_build_object('link', private.liff_link('เปิดปฏิทินเลือกวัน',
           case when act = 'move' then 'x=' || ap.id else 'p=' || pid end)));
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
    private.th_date(n.appt_date), to_char(n.appt_time, 'HH24:MI'), pol.early_min), 'appt', n.id);
end $$;

-- ---------------------------------------------------------------------
-- LIFF calendar
--   p_args: p = patient (book), x = appointment (move), m = first day shown
-- Returns the linked patients, their upcoming appointments and, for the
-- chosen patient, every bookable day with its free times.
-- ---------------------------------------------------------------------
create function public.line_liff(p_user text, p_args jsonb)
returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  pid uuid; aid uuid; ap public.appointments; pol public.queue_policy; clinic uuid;
  now_l timestamp := private.local_now(); days jsonb := '[]'; r record;
begin
  if not exists (select 1 from public.line_links where line_user_id = p_user) then
    return jsonb_build_object('linked', false);
  end if;
  begin
    pid := nullif(p_args->>'p', '')::uuid;
    aid := nullif(p_args->>'x', '')::uuid;
  exception when others then pid := null; aid := null;
  end;
  if aid is not null then
    select a.* into ap from public.appointments a
      join public.line_links l on l.patient_id = a.patient_id and l.line_user_id = p_user
     where a.id = aid and a.status = 'booked' and a.appt_date + a.appt_time > now_l;
    pid := ap.patient_id; -- null when the appointment is not this user's or already closed
  end if;
  if pid is not null and not exists (select 1 from public.line_links where line_user_id = p_user and patient_id = pid) then
    pid := null;
  end if;
  if pid is null and (select count(*) from public.line_links where line_user_id = p_user) = 1 then
    select patient_id into pid from public.line_links where line_user_id = p_user;
  end if;

  if pid is not null then
    select clinic_id into clinic from public.patients where id = pid;
    select * into pol from public.queue_policy where clinic_id = clinic;
    for r in
      select g::date as day,
             (select coalesce(jsonb_agg(to_char(s.t, 'HH24:MI') order by s.t), '[]') from private.day_slots(clinic, g::date) s
               where s.used < s.cap and g::date + s.t > now_l + interval '30 minutes') as free,
             exists (select 1 from public.appointments a where a.patient_id = pid and a.appt_date = g::date
                      and a.status = 'booked' and a.id is distinct from ap.id) as taken
        from generate_series(private.today(), private.today() + pol.line_book_days, interval '1 day') g
    loop
      days := days || jsonb_build_object('d', r.day, 'free', case when r.taken then '[]'::jsonb else r.free end,
                                         'taken', r.taken);
    end loop;
  end if;

  return jsonb_build_object(
    'linked', true,
    'patient', pid,
    'move', case when ap.id is not null then jsonb_build_object('x', ap.id, 'd', ap.appt_date, 't', to_char(ap.appt_time, 'HH24:MI')) end,
    'patients', (select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) order by p.full_name)
                   from public.line_links l join public.patients p on p.id = l.patient_id where l.line_user_id = p_user),
    'appts', (select coalesce(jsonb_agg(jsonb_build_object('x', a.id, 'p', a.patient_id, 'name', p.full_name, 'd', a.appt_date,
                                 't', to_char(a.appt_time, 'HH24:MI'), 'confirmed', a.confirmed_at is not null)
                               order by a.appt_date, a.appt_time), '[]')
                from public.line_links l join public.patients p on p.id = l.patient_id
                join public.appointments a on a.patient_id = p.id
               where l.line_user_id = p_user and a.status = 'booked' and a.appt_date + a.appt_time > now_l),
    'days', days,
    'early_min', pol.early_min);
end $$;

-- Booking / moving / cancelling from the calendar goes through line_appt.
-- A booking or move made there also lands in the chat as a card, so the
-- patient keeps a record and its buttons.
create function public.line_liff_act(p_user text, p_args jsonb)
returns jsonb
language plpgsql set search_path = '' as $$
declare r jsonb;
begin
  if coalesce(p_args->>'a', '') not in ('book', 'move', 'cancel', 'confirm') then
    return jsonb_build_object('text', 'ไม่รู้จักคำสั่งนี้');
  end if;
  r := public.line_appt(p_user, p_args);
  if r ? 'appt' then perform private.notify_appt((r->>'appt')::uuid, r->>'text'); end if;
  -- ok: the page shows a success screen; otherwise the text is an error to show
  return r || jsonb_build_object('ok', r ? 'appt'
    or (p_args->>'a' = 'cancel' and r->>'text' like 'ยกเลิกนัด % แล้ว%')
    or (p_args->>'a' = 'confirm' and r->>'text' like 'ยืนยันนัดแล้ว%'));
end $$;

-- ---------------------------------------------------------------------
-- grants
-- ---------------------------------------------------------------------
revoke all on function private.liff_id(), private.liff_link(text, text), private.line_liff_setting(text),
  private.notify_appt(uuid, text), private.appt_buttons(uuid) from public;
grant execute on function private.line_liff_setting(text) to authenticated;
revoke all on function public.line_liff_setting(text) from public, anon;
grant execute on function public.line_liff_setting(text) to authenticated;
revoke all on function public.line_claim(int), public.line_liff(text, jsonb), public.line_liff_act(text, jsonb), public.line_liff_config() from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.line_claim(int), public.line_liff(text, jsonb), public.line_liff_act(text, jsonb), public.line_liff_config() to service_role;
    grant execute on function private.notify_appt(uuid, text) to service_role;
    grant execute on function private.liff_id(), private.liff_link(text, text), private.appt_buttons(uuid) to service_role;
  end if;
end $$;
