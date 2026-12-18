-- Push queue changes to signed-in staff screens. Realtime applies the
-- same RLS select policy, so each clinic only receives its own rows.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.visits;
  end if;
end $$;
