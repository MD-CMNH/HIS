-- Physiotherapists also move and cancel appointments (owner's decision).
alter policy "front staff update bookings" on public.appointments
  using (clinic_id = (select private.my_clinic()) and (select private.has_role('reception','nurse','doctor','physio')))
  with check (clinic_id = (select private.my_clinic()));

create or replace function public.reschedule_appointment(p_id uuid, p_date date, p_time time)
returns public.appointments
language plpgsql set search_path = '' as $$
begin
  if not private.has_role('reception','nurse','doctor','physio') then raise exception 'ไม่มีสิทธิ์เลื่อนนัด'; end if;
  return private.reschedule_core(p_id, p_date, p_time);
end $$;
