-- Every table that useRealtimeItems subscribes to must be published, or its changes never arrive.
begin;
select plan(1);
select is(
  (select array_agg(tablename::text order by tablename) from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'),
  array['floor_plan_item_placements', 'floor_plan_storage_location_markers', 'floor_plans',
        'item_lots', 'items', 'shopping_list_items'],
  'the published tables match REALTIME_TABLES'
);
select * from finish();
rollback;
