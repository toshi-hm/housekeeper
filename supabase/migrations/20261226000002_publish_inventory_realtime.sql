-- #1491: useRealtimeItems subscribes to these tables, but only the floor-plan tables were published,
-- so changes made on another device never reached an open screen. RLS still applies to subscribers.
do $$
declare
  v_table text;
begin
  foreach v_table in array array['items', 'item_lots', 'shopping_list_items'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = v_table
    ) then
      execute format('alter publication supabase_realtime add table public.%I', v_table);
    end if;
  end loop;
end;
$$;
