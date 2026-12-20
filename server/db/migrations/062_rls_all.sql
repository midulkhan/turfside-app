-- Tables added since 003 had no row level security. The API connects as the owner (not affected); the
-- public Supabase keys have no rights on them anyway. With no policies, this is a second "deny all".
do $$
declare t text;
begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;
