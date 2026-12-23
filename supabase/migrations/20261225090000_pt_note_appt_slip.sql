-- =====================================================================
-- 1. Physiotherapist's progress note: each session keeps S / O / A / P
--    beside the pain scores and the treatment given.
-- 2. Appointment slip: what the patient must do before coming (fasting,
--    bring medicines ...). Printed on the slip, kept when the appointment
--    moves, never sent by LINE. appointments.note stays internal.
-- =====================================================================

alter table public.pt_sessions
  add column subjective text check (length(subjective) <= 2000),
  add column objective  text check (length(objective)  <= 4000),
  add column assessment text check (length(assessment) <= 2000),
  add column plan       text check (length(plan)       <= 2000);

alter table public.appointments add column prep text check (length(prep) <= 500);

-- p_soap: {"s","o","a","p"}; optional, so screens opened before this change keep working
drop function public.record_pt_session(uuid, int, int, int, text, text);
drop function private.record_pt_session(uuid, int, int, int, text, text);

create function private.record_pt_session(p_order uuid, p_pain_before int, p_pain_after int, p_minutes int,
                                          p_treatment text, p_note text, p_soap jsonb) returns public.pt_sessions
language plpgsql security definer set search_path = '' as $$
declare o public.service_orders := private.order_for_dept(p_order); s public.pt_sessions; n int; v uuid; svc bigint; ch bigint;
begin
  if o.dept <> 'physio' then raise exception 'คำสั่งนี้ไม่ใช่กายภาพบำบัด'; end if;
  select count(*) + 1 into n from public.pt_sessions where order_id = o.id;
  -- today's open visit of the patient, if any (for billing)
  -- (not yet paid: after the receipt the bill must not change)
  select id into v from public.visits
   where patient_id = o.patient_id and visit_date = private.today() and status in ('triage', 'doctor', 'payment');
  insert into public.pt_sessions (clinic_id, order_id, patient_id, visit_id, session_no, by,
                                  pain_before, pain_after, minutes, treatment, note,
                                  subjective, objective, assessment, plan)
  values (o.clinic_id, o.id, o.patient_id, v, n, (select auth.uid()), p_pain_before, p_pain_after, p_minutes,
          trim(p_treatment), nullif(trim(p_note), ''),
          nullif(trim(p_soap ->> 's'), ''), nullif(trim(p_soap ->> 'o'), ''),
          nullif(trim(p_soap ->> 'a'), ''), nullif(trim(p_soap ->> 'p'), ''))
  returning * into s;
  -- one physiotherapy fee per session, from the price list
  if v is not null then
    select id into svc from public.services where clinic_id = o.clinic_id and code = 'PT' and active;
    if svc is not null then
      insert into public.visit_charges (visit_id, service_id, qty, unit_price) values (v, svc, 1, 0) returning id into ch;
      update public.pt_sessions set charge_id = ch where id = s.id returning * into s;
    end if;
  end if;
  update public.service_orders
     set status = case when n >= sessions then 'done' else 'in_progress' end,
         done_at = case when n >= sessions then now() end
   where id = o.id;
  return s;
end $$;

create function public.record_pt_session(p_order uuid, p_pain_before int, p_pain_after int, p_minutes int,
                                         p_treatment text, p_note text, p_soap jsonb default null) returns public.pt_sessions
language sql set search_path = '' as $$
  select private.record_pt_session(p_order, p_pain_before, p_pain_after, p_minutes, p_treatment, p_note, p_soap) $$;

revoke all on function private.record_pt_session(uuid, int, int, int, text, text, jsonb),
                       public.record_pt_session(uuid, int, int, int, text, text, jsonb) from public, anon;
grant execute on function private.record_pt_session(uuid, int, int, int, text, text, jsonb),
                          public.record_pt_session(uuid, int, int, int, text, text, jsonb) to authenticated;

-- a moved appointment keeps its preparation text
create or replace function private.reschedule_core(p_id uuid, p_date date, p_time time)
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
  insert into public.appointments (clinic_id, patient_id, appt_date, appt_time, via, reason, note, prep, created_by)
  values (a.clinic_id, a.patient_id, p_date, p_time, a.via, a.reason, a.note, a.prep, coalesce(coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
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
