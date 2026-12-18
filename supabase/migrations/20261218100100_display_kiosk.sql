-- =====================================================================
-- Screen devices: waiting-room queue board and self check-in kiosk.
--
-- A TV or kiosk signs in with a staff row of role 'display'. That account
-- reads NO table directly:
--   * private.my_clinic() and private.my_clinic_clinical() return null for
--     it, so every "own clinic" policy denies it (patients, visits, LINE,
--     porter jobs, ...). It may read only its own staff row.
--   * display_board() returns queue numbers, status and call time only.
--   * kiosk_checkin(cid, birth year) issues a K-channel queue number to a
--     registered patient whose ID and birth year both match. The answer
--     never contains a name, and "not found" does not say which part was
--     wrong. Repeated misses lock the kiosk for a few minutes.
-- New patients still register at the counter (allergy history must be
-- taken by staff).
-- =====================================================================

create or replace function private.my_clinic() returns uuid
language sql stable security definer set search_path = '' as $$
  select clinic_id from public.staff
   where user_id = (select auth.uid()) and active and role <> 'display'
$$;

create or replace function private.my_clinic_clinical() returns uuid
language sql stable security definer set search_path = '' as $$
  select clinic_id from public.staff
   where user_id = (select auth.uid()) and active and role not in ('porter', 'display')
$$;

-- every account may read its own staff row (the app needs the role)
create policy "read own staff row" on public.staff for select to authenticated
  using (user_id = (select auth.uid()));

-- clinic of a caller allowed to drive a queue screen: display devices and
-- clinic staff (not porters)
create function private.screen_clinic() returns uuid
language sql stable security definer set search_path = '' as $$
  select clinic_id from public.staff
   where user_id = (select auth.uid()) and active and role <> 'porter'
$$;

-- clinic of a caller allowed to issue kiosk numbers
create function private.kiosk_clinic() returns uuid
language sql stable security definer set search_path = '' as $$
  select clinic_id from public.staff
   where user_id = (select auth.uid()) and active and role in ('display', 'reception', 'admin')
$$;

create table private.kiosk_attempts (
  id      bigint generated always as identity primary key,
  user_id uuid not null,
  at      timestamptz not null default now(),
  ok      boolean not null
);
create index kiosk_attempts_user_at on private.kiosk_attempts (user_id, at);
alter table private.kiosk_attempts enable row level security;
revoke all on private.kiosk_attempts from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Queue board: numbers only
-- ---------------------------------------------------------------------
create function private.display_board() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := private.screen_clinic();
begin
  if c is null then raise exception 'ไม่มีสิทธิ์เปิดจอคิว'; end if;
  return jsonb_build_object(
    'clinic', (select name from public.clinics where id = c),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object('id', v.id, 'queue_no', v.queue_no, 'status', v.status,
                                          'called_at', v.called_at, 'ahead', v.ahead) order by v.status_at)
        from (select id, queue_no, status, called_at, status_at,
                     (row_number() over (partition by status order by coalesce(esi, 3), status_at) - 1)::int as ahead
                from public.visits
               where clinic_id = c and visit_date = private.today()
                 and status in ('triage', 'doctor', 'pharmacy', 'payment')) v), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------
-- Kiosk self check-in
-- ---------------------------------------------------------------------
create function private.kiosk_checkin(p_cid text, p_birth_year_be int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.kiosk_clinic(); me uuid := (select auth.uid());
        p public.patients; v public.visits; ap public.appointments;
        d date := private.today(); n int; ahead int; misses int; existing boolean := false;
begin
  if c is null then raise exception 'อุปกรณ์นี้ไม่มีสิทธิ์ออกคิว'; end if;

  select count(*) into misses from private.kiosk_attempts
   where user_id = me and not ok and at > now() - interval '5 minutes';
  if misses >= 8 then
    return jsonb_build_object('ok', false, 'reason', 'locked');
  end if;

  p_cid := regexp_replace(coalesce(p_cid, ''), '\D', '', 'g');
  if not private.cid_ok(p_cid) then
    insert into private.kiosk_attempts (user_id, ok) values (me, false);
    return jsonb_build_object('ok', false, 'reason', 'bad_cid');
  end if;

  select * into p from public.patients
   where clinic_id = c and cid = p_cid
     and extract(year from dob)::int + 543 = p_birth_year_be;
  if p.id is null then
    insert into private.kiosk_attempts (user_id, ok) values (me, false);
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  insert into private.kiosk_attempts (user_id, ok) values (me, true);

  select * into v from public.visits
   where patient_id = p.id and visit_date = d and status not in ('done', 'cancelled');
  if v.id is not null then
    existing := true;
  else
    select * into ap from public.appointments
     where patient_id = p.id and appt_date = d and status = 'booked' for update;

    insert into public.queue_counters as q (clinic_id, day, channel, n) values (c, d, 'K', 1)
    on conflict (clinic_id, day, channel) do update set n = q.n + 1
    returning q.n into n;

    insert into public.visits (clinic_id, patient_id, visit_date, vn, queue_no, channel, appointment_id)
    values (c, p.id, d, 'V' || to_char(d, 'YYMMDD') || '-' || lpad(nextval('public.visit_seq')::text, 5, '0'),
            'K' || lpad(n::text, 3, '0'), 'K', ap.id)
    returning * into v;

    if ap.id is not null then
      update public.appointments set status = 'checked', visit_id = v.id where id = ap.id;
    end if;
  end if;

  select count(*) into ahead from public.visits
   where clinic_id = c and visit_date = d and status = v.status and id <> v.id
     and status_at < v.status_at;

  if not existing and p.line_name is not null then
    insert into public.line_messages (clinic_id, patient_id, body)
    values (c, p.id, format('%sได้คิว %s จากตู้ kiosk มีผู้ป่วยก่อนหน้า %s คน',
                            case when ap.id is not null then 'เช็คอินนัดแล้ว ' else '' end, v.queue_no, ahead));
  end if;

  return jsonb_build_object('ok', true, 'queue_no', v.queue_no, 'status', v.status,
    'station', private.station(v.status), 'ahead', ahead, 'existing', existing,
    'appointment', v.appointment_id is not null, 'at', to_char(private.local_now(), 'DD/MM/YYYY HH24:MI'),
    'clinic', (select name from public.clinics where id = c));
end $$;

-- public wrappers run as the caller
create function public.display_board() returns jsonb
language sql set search_path = '' as $$ select private.display_board() $$;
create function public.kiosk_checkin(p_cid text, p_birth_year_be int) returns jsonb
language sql set search_path = '' as $$ select private.kiosk_checkin(p_cid, p_birth_year_be) $$;

do $$
declare f text;
begin
  foreach f in array array['private.screen_clinic()', 'private.kiosk_clinic()', 'private.display_board()',
                           'private.kiosk_checkin(text,int)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array['public.display_board()', 'public.kiosk_checkin(text,int)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
