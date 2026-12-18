-- A closed appointment (checked / noshow / cancelled) is history: its
-- status, cancel reason and confirmation can no longer change. Stops a
-- stale screen from "cancelling" a row that was already moved or
-- cancelled (and overwriting why). Linking a moved appointment to its
-- replacement (rescheduled_to) stays allowed.
create function private.appointments_closed_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status <> 'booked'
     and (new.status, new.cancel_reason, new.confirmed_at) is distinct from (old.status, old.cancel_reason, old.confirmed_at) then
    raise exception 'นัดนี้ปิดไปแล้ว (%) กรุณาโหลดหน้าใหม่', old.status;
  end if;
  return new;
end $$;

create trigger appointments_closed_guard before update on public.appointments
  for each row execute function private.appointments_closed_guard();

revoke all on function private.appointments_closed_guard() from public;
