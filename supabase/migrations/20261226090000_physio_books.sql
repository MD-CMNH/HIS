-- Physiotherapists book their patient's next session themselves.
-- Moving and cancelling stay with reception, nurses and doctors.
alter policy "front staff book" on public.appointments
  with check (clinic_id = (select private.my_clinic()) and (select private.has_role('reception','nurse','doctor','physio')));

-- The confirmation is written by the system, not with the booker's own
-- rights: a physiotherapist can book but cannot message patients freely.
create function private.notify_appt(p_patient uuid, p_appt uuid, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.line_messages (clinic_id, patient_id, body, appointment_id)
  select p.clinic_id, p.id, p_body, p_appt from public.patients p
   where p.id = p_patient and p.line_name is not null
     and ((select auth.uid()) is null or p.clinic_id = private.my_clinic());
end $$;
revoke all on function private.notify_appt(uuid, uuid, text) from public, anon;
grant execute on function private.notify_appt(uuid, uuid, text) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function private.notify_appt(uuid, uuid, text) to service_role;
  end if;
end $$;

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
    perform private.notify_appt(new.patient_id, new.id, format(
      'นัดหมาย %s เวลา %s น. เมื่อมาถึงคลินิกกด "เช็คอิน" ได้ตั้งแต่ %s นาทีก่อนเวลานัด ถ้าเลยเวลานัดเกิน %s นาที ระบบจะคืนคิว',
      private.th_date(new.appt_date), to_char(new.appt_time, 'HH24:MI'), pol.early_min, pol.grace_min));
  end if;
  return new;
end $$;
