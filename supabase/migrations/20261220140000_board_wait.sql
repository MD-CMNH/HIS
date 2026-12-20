-- Queue board: "about N minutes" per station. Service time per patient is
-- estimated from today's status log as a single-server queue: service
-- starts when the patient arrived or the previous one left, whichever is
-- later, and ends when this one leaves. Average of the last 10, with
-- defaults until 3 patients have gone through.

create function private.station_minutes(p_clinic uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with seg as (
    select l.status, l.at as entered,
           lead(l.at) over (partition by l.visit_id order by l.at, l.id) as left_at
      from public.visit_status_log l
      join public.visits v on v.id = l.visit_id
     where l.clinic_id = p_clinic and v.visit_date = private.today()
  ), done as (
    select status, left_at,
           extract(epoch from left_at - greatest(entered, lag(left_at) over (partition by status order by left_at))) / 60 as m
      from seg where left_at is not null and status in ('triage', 'doctor', 'payment', 'pharmacy')
  ), last10 as (
    select status, m, row_number() over (partition by status order by left_at desc) as rn from done where m > 0
  ), est as (
    select status, avg(m) as m, count(*) as n from last10 where rn <= 10 group by status
  )
  select jsonb_object_agg(s.status, round(least(45, greatest(1,
           case when e.n >= 3 then e.m else s.dflt end)))::int)
    from (values ('triage', 5), ('doctor', 12), ('payment', 3), ('pharmacy', 5)) s(status, dflt)
    left join est e on e.status::text = s.status
$$;

create or replace function private.display_board() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := private.screen_clinic();
begin
  if c is null then raise exception 'ไม่มีสิทธิ์เปิดจอคิว'; end if;
  return jsonb_build_object(
    'clinic', (select name from public.clinics where id = c),
    'mins', private.station_minutes(c),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object('id', v.id, 'queue_no', v.queue_no, 'status', v.status,
                                          'called_at', v.called_at, 'ahead', v.ahead) order by v.status_at)
        from (select id, queue_no, status, called_at, status_at,
                     (row_number() over (partition by status order by coalesce(esi, 3), status_at) - 1)::int as ahead
                from public.visits
               where clinic_id = c and visit_date = private.today()
                 and status in ('triage', 'doctor', 'pharmacy', 'payment')) v), '[]'::jsonb));
end $$;

-- for the staff board (it reads the queue itself)
create function private.board_minutes() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := private.screen_clinic();
begin
  if c is null then raise exception 'ไม่มีสิทธิ์เปิดจอคิว'; end if;
  return private.station_minutes(c);
end $$;
create function public.board_minutes() returns jsonb
language sql set search_path = '' as $$ select private.board_minutes() $$;

revoke all on function private.station_minutes(uuid) from public, anon, authenticated;
revoke all on function private.board_minutes() from public, anon;
grant execute on function private.board_minutes() to authenticated;
revoke all on function public.board_minutes() from public, anon;
grant execute on function public.board_minutes() to authenticated;
