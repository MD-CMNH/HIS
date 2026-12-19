-- =====================================================================
-- Kiosk "call staff" button.
--   * kiosk_call_staff() is pressed on a kiosk (display account, or a
--     reception/admin login running the kiosk). It records one open call
--     per device; pressing again within 3 minutes returns the same call.
--   * Front-desk staff see open calls live and close them with
--     kiosk_call_done(id). Calls say nothing about a patient.
-- =====================================================================

create table public.kiosk_calls (
  id         bigint generated always as identity primary key,
  clinic_id  uuid not null references public.clinics (id),
  device     text not null,
  called_by  uuid not null,
  called_at  timestamptz not null default now(),
  done_at    timestamptz,
  done_by    uuid
);
create index kiosk_calls_open on public.kiosk_calls (clinic_id, called_at) where done_at is null;

alter table public.kiosk_calls enable row level security;
revoke all on public.kiosk_calls from anon, authenticated;
grant select on public.kiosk_calls to authenticated;
-- clinical staff of the clinic (not porters, not screen devices)
create policy "clinic staff read kiosk calls" on public.kiosk_calls for select to authenticated
  using (clinic_id = (select private.my_clinic_clinical()));

create function private.kiosk_call_staff() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.kiosk_clinic(); me uuid := (select auth.uid()); k public.kiosk_calls;
begin
  if c is null then raise exception 'อุปกรณ์นี้ไม่มีสิทธิ์เรียกเจ้าหน้าที่'; end if;
  select * into k from public.kiosk_calls
   where called_by = me and done_at is null and called_at > now() - interval '3 minutes'
   order by called_at desc limit 1;
  if k.id is null then
    insert into public.kiosk_calls (clinic_id, device, called_by)
    values (c, coalesce((select display_name from public.staff where user_id = me), 'ตู้ Kiosk'), me)
    returning * into k;
  end if;
  return jsonb_build_object('ok', true, 'id', k.id);
end $$;

create function private.kiosk_call_done(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.my_clinic_clinical();
begin
  if c is null then raise exception 'ไม่มีสิทธิ์'; end if;
  update public.kiosk_calls set done_at = now(), done_by = (select auth.uid())
   where id = p_id and clinic_id = c and done_at is null;
end $$;

create function public.kiosk_call_staff() returns jsonb
language sql set search_path = '' as $$ select private.kiosk_call_staff() $$;
create function public.kiosk_call_done(p_id bigint) returns void
language sql set search_path = '' as $$ select private.kiosk_call_done(p_id) $$;

do $$
declare f text;
begin
  foreach f in array array['private.kiosk_call_staff()', 'private.kiosk_call_done(bigint)',
                           'public.kiosk_call_staff()', 'public.kiosk_call_done(bigint)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.kiosk_calls;
  end if;
end $$;
