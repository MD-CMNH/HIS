-- Advisor fixes for the LINE OA migration:
-- * pg_net belongs in the extensions schema, not public. It is not
--   relocatable, so recreate it while its request queue is empty
--   (net.http_post keeps working: its functions live in schema net).
-- * private.line_link_failures gets a primary key.

do $$
begin
  if exists (select 1 from pg_extension e join pg_namespace n on n.oid = e.extnamespace
             where e.extname = 'pg_net' and n.nspname = 'public') then
    drop extension pg_net;
    create schema if not exists extensions;
    create extension pg_net with schema extensions;
  end if;
end $$;

alter table private.line_link_failures
  add column if not exists id bigint generated always as identity primary key;
