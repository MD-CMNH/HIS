-- =====================================================================
-- Queue background jobs, run every minute by pg_cron:
--   * remind patients 30 minutes before their appointment
--   * release appointments not checked in within the grace period
--   * tell patients when only N queues are ahead of them
-- Messages go to public.line_messages (the LINE outbox).
-- =====================================================================

create function private.process_queue_events() returns void
language plpgsql security definer set search_path = '' as $$
declare a record; v record; now_l timestamp := private.local_now();
begin
  for a in
    with u as (
      update public.appointments ap set reminded = true
        from public.queue_policy pol
       where pol.clinic_id = ap.clinic_id and ap.status = 'booked' and not ap.reminded
         and ap.appt_date + ap.appt_time > now_l
         and ap.appt_date + ap.appt_time - now_l <= interval '30 minutes'
      returning ap.*)
    select * from u
  loop
    perform private.notify(a.patient_id, format(
      'เตือนนัด: อีก %s นาทีถึงเวลานัด %s น. เมื่อมาถึงคลินิกกด "เช็คอิน" หรือเสียบบัตรที่ kiosk',
      ceil(extract(epoch from (a.appt_date + a.appt_time - now_l)) / 60)::int, to_char(a.appt_time, 'HH24:MI')));
  end loop;

  for a in
    with u as (
      update public.appointments ap set status = 'noshow'
        from public.queue_policy pol
       where pol.clinic_id = ap.clinic_id and ap.status = 'booked'
         and ap.appt_date + ap.appt_time + make_interval(mins => pol.grace_min) < now_l
      returning ap.*, pol.grace_min)
    select * from u
  loop
    perform private.notify(a.patient_id, format(
      'เลยเวลานัด %s น. เกิน %s นาที ระบบยกเลิกนัดและคืนคิวให้ผู้อื่นแล้ว ถ้ายังต้องการตรวจ จองใหม่หรือรับบัตรคิวที่ kiosk ได้',
      to_char(a.appt_time, 'HH24:MI'), a.grace_min));
  end loop;

  for v in
    with q as (
      select vv.id, vv.patient_id, vv.queue_no, vv.status, vv.near_notified, pol.near_n,
             row_number() over (partition by vv.clinic_id, vv.status order by coalesce(vv.esi, 3), vv.status_at) - 1 as ahead
        from public.visits vv join public.queue_policy pol on pol.clinic_id = vv.clinic_id
       where vv.visit_date = private.today() and vv.status in ('triage','doctor','pharmacy'))
    select * from q where ahead between 1 and near_n and near_notified is distinct from status
  loop
    update public.visits set near_notified = v.status where id = v.id;
    perform private.notify(v.patient_id, format('ใกล้ถึงคิว %s แล้ว: เหลืออีก %s คิว (%s) กรุณากลับมารอหน้าห้อง',
      v.queue_no, v.ahead, private.station(v.status)));
  end loop;
end $$;

revoke all on function private.process_queue_events() from public;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    execute $q$select cron.schedule('process-queue-events', '* * * * *', 'select private.process_queue_events()')$q$;
  else
    raise notice 'pg_cron not available: run private.process_queue_events() on a schedule some other way';
  end if;
end $$;
