begin;
select plan(36);

insert into auth.users (id, email) values
  ('14141414-1111-1111-1111-111111111111', 'freezing-a@example.com'),
  ('14141414-2222-2222-2222-222222222222', 'freezing-b@example.com');
insert into items (id, user_id, name, content_amount)
  values ('14141414-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '14141414-1111-1111-1111-111111111111', 'Bread', 1);
insert into item_lots (id, user_id, item_id, units, purchased_units, expiry_date)
  values ('14141414-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '14141414-1111-1111-1111-111111111111',
    '14141414-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 1, 1, '2020-01-01');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"14141414-1111-1111-1111-111111111111","role":"authenticated"}', true);
select lives_ok($q$ select public.set_lot_freezing(id, 'frozen', updated_at, 14, 2) from item_lots
  where id = '14141414-bbbb-bbbb-bbbb-bbbbbbbbbbbb' $q$, 'owner can freeze a food lot');
select is((select expiry_date from item_lots where id='14141414-bbbb-bbbb-bbbb-bbbbbbbbbbbb'), '2020-01-01'::date, 'original expiry retained');
select ok((select effective_expiry_date = (frozen_at at time zone 'UTC')::date + 14 from item_lots where id='14141414-bbbb-bbbb-bbbb-bbbbbbbbbbbb'), 'frozen expiry uses the frozen date plus override');
select is((select frozen_lot_count from items where id='14141414-aaaa-aaaa-aaaa-aaaaaaaaaaaa'), 1, 'frozen count updated');
select is((select expiry_date from items where id='14141414-aaaa-aaaa-aaaa-aaaaaaaaaaaa'), (select effective_expiry_date from item_lots where id='14141414-bbbb-bbbb-bbbb-bbbbbbbbbbbb'), 'item consumers see effective expiry');
update items set expiry_date='1999-01-01', frozen_lot_count=0
  where id='14141414-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
select is((select expiry_date from items where id='14141414-aaaa-aaaa-aaaa-aaaaaaaaaaaa'), (select effective_expiry_date from item_lots where id='14141414-bbbb-bbbb-bbbb-bbbbbbbbbbbb'), 'stale client aggregates cannot restore the original alert');
select is((select count(*)::int from lot_freezing_events), 1, 'one audit event');
select throws_ok($q$ select public.set_lot_freezing(id, 'frozen', updated_at, 14, 2) from item_lots where id='14141414-bbbb-bbbb-bbbb-bbbbbbbbbbbb' $q$, '40001', 'Invalid freezing transition', 'repeated freeze rejected');
select throws_ok($q$ select public.set_lot_freezing(id, 'thawed', updated_at, 14, 0) from item_lots where id='14141414-bbbb-bbbb-bbbb-bbbbbbbbbbbb' $q$, '22023', 'Invalid freezing input', 'zero duration rejected');
select throws_ok($q$ select public.set_lot_freezing(id, 'thawed', updated_at, 3651, 2) from item_lots where id='14141414-bbbb-bbbb-bbbb-bbbbbbbbbbbb' $q$, '22023', 'Invalid freezing input', 'excessive duration rejected');
select lives_ok($q$ select public.set_lot_freezing(id, 'thawed', updated_at, 14, 1) from item_lots where id='14141414-bbbb-bbbb-bbbb-bbbbbbbbbbbb' $q$, 'thaw succeeds');
select ok((select frozen_at is not null and thawed_at is not null from item_lots where id='14141414-bbbb-bbbb-bbbb-bbbbbbbbbbbb'), 'thaw retains freezing timestamp');
select ok((select effective_expiry_date = (thawed_at at time zone 'UTC')::date + 1 from item_lots where id='14141414-bbbb-bbbb-bbbb-bbbbbbbbbbbb'), 'thaw expiry uses override');
select is((select frozen_lot_count from items where id='14141414-aaaa-aaaa-aaaa-aaaaaaaaaaaa'), 0, 'thawed is not frozen');
select lives_ok($q$ select public.set_lot_freezing(id, 'frozen', updated_at, 7, 2) from item_lots where id='14141414-bbbb-bbbb-bbbb-bbbbbbbbbbbb' $q$, 'refreeze succeeds');
select is((select count(*)::int from lot_freezing_events), 3, 'all cycles retained');
select is((select count(distinct lot_id)::int from lot_freezing_events where action='frozen'), 1, 'rescued lot counted once');
select throws_ok($q$ select public.set_lot_freezing(id, 'thawed', '2000-01-01', 14, 2) from item_lots where id='14141414-bbbb-bbbb-bbbb-bbbbbbbbbbbb' $q$, '40001', 'Lot changed', 'stale snapshot rejected');

select set_config('request.jwt.claims', '{"sub":"14141414-2222-2222-2222-222222222222","role":"authenticated"}', true);
select is((select count(*)::int from lot_freezing_events), 0, 'other household cannot read history');
select throws_ok($q$ select public.set_lot_freezing('14141414-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'thawed', now(), 14, 2) $q$, '42501', 'Lot unavailable', 'other household cannot freeze or thaw');

select set_config('request.jwt.claims', '{"sub":"14141414-1111-1111-1111-111111111111","role":"authenticated"}', true);
select throws_ok('delete from public.lot_freezing_events', '42501', 'permission denied for table lot_freezing_events', 'history is read only');
insert into item_lots (id, user_id, item_id, units, purchased_units, expiry_date)
  values ('14141414-cccc-cccc-cccc-cccccccccccc', '14141414-1111-1111-1111-111111111111',
    '14141414-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 1, 1, (clock_timestamp() at time zone 'UTC')::date + 3);
select is((select expiry_date from items where id='14141414-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  (clock_timestamp() at time zone 'UTC')::date + 3, 'mixed lots use the earliest effective expiry');
delete from item_lots where id='14141414-cccc-cccc-cccc-cccccccccccc';
select is((select expiry_date from items where id='14141414-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  (select effective_expiry_date from item_lots where id='14141414-bbbb-bbbb-bbbb-bbbbbbbbbbbb'), 'removing a fresh lot restores frozen expiry');
insert into items (id, user_id, name, content_amount, item_type)
  values ('14141414-dddd-dddd-dddd-dddddddddddd', '14141414-1111-1111-1111-111111111111', 'Soap', 1, 'daily_goods');
insert into item_lots (id, user_id, item_id, units, purchased_units)
  values ('14141414-eeee-eeee-eeee-eeeeeeeeeeee', '14141414-1111-1111-1111-111111111111',
    '14141414-dddd-dddd-dddd-dddddddddddd', 1, 1);
select throws_ok($q$ select public.set_lot_freezing(id, 'frozen', updated_at, 14, 2) from item_lots where id='14141414-eeee-eeee-eeee-eeeeeeeeeeee' $q$, '22023', 'No food stock', 'daily goods cannot be frozen');
update item_lots set units=0 where id='14141414-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
select is((select expiry_date from items where id='14141414-aaaa-aaaa-aaaa-aaaaaaaaaaaa'), null::date, 'depleted lots do not affect expiry');
select is((select frozen_lot_count from items where id='14141414-aaaa-aaaa-aaaa-aaaaaaaaaaaa'), 0, 'depleted lots are excluded from frozen counts');
select throws_ok($q$ select public.set_lot_freezing(id, 'thawed', updated_at, 14, 2) from item_lots where id='14141414-bbbb-bbbb-bbbb-bbbbbbbbbbbb' $q$, '22023', 'No food stock', 'depleted lot cannot be thawed');
delete from item_lots where id='14141414-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
select is((select count(*)::int from lot_freezing_events), 3, 'history survives lot replacement');

-- Existing writers must keep working once the aggregate triggers are installed.
insert into items (id, user_id, name, content_amount, units, expiry_date)
  values ('14141414-ffff-ffff-ffff-ffffffffffff', '14141414-1111-1111-1111-111111111111', 'Legacy', 1, 1, '2030-01-01');
update items set expiry_date='2030-02-02' where id='14141414-ffff-ffff-ffff-ffffffffffff';
select is((select expiry_date from items where id='14141414-ffff-ffff-ffff-ffffffffffff'), '2030-02-02'::date, 'lot-less items still accept direct expiry edits');

insert into items (id, user_id, name, content_amount)
  values ('14141414-abab-abab-abab-abababababab', '14141414-1111-1111-1111-111111111111', 'Fish', 1);
insert into item_lots (id, user_id, item_id, units, purchased_units, expiry_date)
  values ('14141414-acac-acac-acac-acacacacacac', '14141414-1111-1111-1111-111111111111',
    '14141414-abab-abab-abab-abababababab', 1, 1, '2030-01-01');
select is((select expiry_date from items where id='14141414-abab-abab-abab-abababababab'), '2030-01-01'::date, 'unfrozen lots keep the labelled expiry in the aggregate');
select lives_ok($q$ select public.set_lot_freezing(id, 'frozen', updated_at, 14, 2) from item_lots where id='14141414-acac-acac-acac-acacacacacac' $q$, 'lot frozen before bulk consumption');
select lives_ok($q$ select public.bulk_consume_items(array['14141414-abab-abab-abab-abababababab']::uuid[]) $q$, 'bulk consumption works with frozen lots');
select ok((select units = 0 and expiry_date is null and frozen_lot_count = 0 from items where id='14141414-abab-abab-abab-abababababab'), 'bulk consumption clears expiry and frozen count');

insert into item_lots (id, user_id, item_id, units, purchased_units, expiry_date)
  values ('14141414-adad-adad-adad-adadadadadad', '14141414-1111-1111-1111-111111111111',
    '14141414-abab-abab-abab-abababababab', 1, 1, '2030-01-01');
select lives_ok($q$ delete from items where id='14141414-abab-abab-abab-abababababab' $q$, 'item deletion cascades through the lot trigger');
select is((select count(*)::int from item_lots where id='14141414-adad-adad-adad-adadadadadad'), 0, 'cascade removes the lots');
select is((select count(*)::int from lot_freezing_events), 4, 'history survives item deletion');

select * from finish();
rollback;
