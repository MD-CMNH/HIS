-- Each physiotherapy session puts the PT fee (price list code 'PT') on the
-- patient's open, not-yet-paid visit of the day. Without such a visit the
-- session is still recorded and the screen says no fee was added.

alter table public.pt_sessions add column charge_id bigint references public.visit_charges (id) on delete set null;

create or replace function private.record_pt_session(p_order uuid, p_pain_before int, p_pain_after int, p_minutes int,
                                          p_treatment text, p_note text) returns public.pt_sessions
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
                                  pain_before, pain_after, minutes, treatment, note)
  values (o.clinic_id, o.id, o.patient_id, v, n, (select auth.uid()), p_pain_before, p_pain_after, p_minutes,
          trim(p_treatment), nullif(trim(p_note), ''))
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
