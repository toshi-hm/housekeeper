-- Current state is backed up; audit history is durable local data, not invented on restore.
begin;
select no_plan();
insert into auth.users (id, email) values
  ('14441444-1111-4111-8111-111111111111', 'backup-freezing-a@example.com'),
  ('14441444-2222-4222-8222-222222222222', 'backup-freezing-b@example.com');
select set_config('request.jwt.claims', '{"sub":"14441444-1111-4111-8111-111111111111","role":"authenticated"}', true);
set local role authenticated;

select lives_ok($q$ select * from public.import_items_batch('[{
  "name":"Frozen backup", "barcode":"freeze-backup", "content_amount":1, "content_unit":"piece",
  "warranty_until":"2030-12-31", "lots":[
    {"units":3,"purchased_units":2,"purchase_date":"2026-12-15","expiry_date":"2026-12-20",
     "frozen_at":"2026-12-18T00:00:00Z","thawed_at":null,"freeze_days":30,"thaw_days":2}
  ]}]', 'overwrite') $q$, 'new frozen backup imports');
select results_eq($q$ select l.units, l.purchased_units, l.expiry_date, l.effective_expiry_date,
  i.expiry_date, i.frozen_lot_count, i.warranty_until from item_lots l join items i on i.id = l.item_id
  where i.barcode = 'freeze-backup' $q$,
  $q$ values (3, 2, '2026-12-20'::date, '2027-01-17'::date, '2027-01-17'::date, 1, '2030-12-31'::date) $q$,
  'original and effective expiry, edited quantity, warranty and aggregates restored');
select is((select count(*)::int from lot_freezing_events), 0, 'restore does not invent freeze events');

select * from public.set_lot_freezing((select id from item_lots), 'thawed', (select updated_at from item_lots), 30, 2);
select * from public.set_lot_freezing((select id from item_lots), 'frozen', (select updated_at from item_lots), 14, 1);
create temp table saved_lot as select * from item_lots;
create temp table saved_events as select * from lot_freezing_events;
create temp table backup as select jsonb_build_array(jsonb_build_object(
  'name', i.name, 'barcode', i.barcode, 'content_amount', i.content_amount, 'content_unit', i.content_unit,
  'lots', (select jsonb_agg(to_jsonb(l)) from item_lots l where l.item_id = i.id))) as payload
  from items i where i.barcode = 'freeze-backup';
select lives_ok($q$ select * from public.import_items_batch((select payload from backup), 'overwrite') $q$, 'refrozen overwrite succeeds');
select results_eq($q$ select id, expiry_date, effective_expiry_date, frozen_at, thawed_at, freeze_days, thaw_days from item_lots $q$,
  $q$ select id, expiry_date, effective_expiry_date, frozen_at, thawed_at, freeze_days, thaw_days from saved_lot $q$,
  'refrozen overwrite keeps cycle and audit identity');
select results_eq('select * from lot_freezing_events order by id', 'select * from saved_events order by id', 'overwrite leaves every audit event untouched');

-- Old format: missing all four fields preserves an unambiguous existing lot.
select lives_ok($q$ select * from public.import_items_batch('[{
  "name":"Old backup", "barcode":"freeze-backup", "content_amount":1, "content_unit":"piece",
  "lots":[{"units":4,"purchase_date":"2026-12-15","expiry_date":"2026-12-20"}]}]', 'overwrite') $q$,
  'legacy overwrite recovers known freezing state and purchase quantity');
select results_eq($q$ select id, purchased_units, frozen_at, thawed_at, effective_expiry_date from item_lots $q$,
  $q$ select id, purchased_units, frozen_at, thawed_at, effective_expiry_date from saved_lot $q$, 'legacy restore preserves known state');
select is((select warranty_until from items), '2030-12-31'::date, 'legacy restore preserves warranty');
select throws_ok($q$ select * from public.import_items_batch('[{
  "name":"Wrong match", "barcode":"freeze-backup", "content_amount":1, "content_unit":"piece",
  "lots":[{"units":1,"expiry_date":"2027-01-01"}]}]', 'overwrite') $q$,
  '22023', null, 'unmatchable legacy freezing state fails atomically');

-- Every invalid second item must roll back an otherwise valid first overwrite.
select throws_ok(format($q$ select * from public.import_items_batch(
  (select payload from backup) || jsonb_build_array(jsonb_build_object(
    'name','Invalid', 'content_amount',1,'content_unit','piece','lots',jsonb_build_array(%s::jsonb))), 'overwrite') $q$, quote_literal(bad.lot)),
  bad.code, null, 'invalid state rejected: ' || bad.lot)
from (values
  ('{"units":1,"frozen_at":"2026-12-18T00:00:00Z"}', '23514'),
  ('{"units":1,"thawed_at":"2026-12-18T00:00:00Z"}', '23514'),
  ('{"units":1,"freeze_days":30}', '23514'),
  ('{"units":1,"frozen_at":"2026-12-18T00:00:00Z","thawed_at":"2026-12-17T00:00:00Z","freeze_days":30,"thaw_days":2}', '23514'),
  ('{"units":1,"frozen_at":"2026-12-18T00:00:00Z","freeze_days":0,"thaw_days":2}', '23514'),
  ('{"units":1,"frozen_at":"2026-12-18T00:00:00Z","freeze_days":3651,"thaw_days":2}', '23514'),
  ('{"units":1,"frozen_at":"2026-12-18T00:00:00Z","freeze_days":30,"thaw_days":1.5}', '22P02'),
  ('{"units":1,"frozen_at":"invalid","freeze_days":30,"thaw_days":2}', '22007'),
  ('{"units":1,"frozen_at":"infinity","freeze_days":30,"thaw_days":2}', '22023'),
  ('{"units":1,"expiry_date":"2026-02-30"}', '22008')
) as bad(lot, code);
select results_eq('select name from items', $$ values ('Old backup'::text) $$, 'bad batches do not change the earlier item');
select is((select units from item_lots), 4, 'bad batches do not replace the earlier lots');
select results_eq('select * from lot_freezing_events order by id', 'select * from saved_events order by id', 'bad batches leave history unchanged');

select * from public.import_items_batch('[{"name":"Ambiguous","barcode":"ambiguous-backup","content_amount":1,"content_unit":"piece","lots":[
  {"units":1,"frozen_at":"2026-12-18T00:00:00Z","freeze_days":30,"thaw_days":2},
  {"units":1}
]}]', 'duplicate');
select throws_ok($q$ select * from public.import_items_batch('[{"name":"Ambiguous old","barcode":"ambiguous-backup","content_amount":1,"content_unit":"piece","lots":[{"units":2}]}]', 'overwrite') $q$,
 '22023', null, 'legacy backups cannot guess among identical purchases with known freezing');
select is((select count(*)::int from item_lots l join items i on i.id=l.item_id where i.barcode='ambiguous-backup'), 2, 'ambiguous failure preserves both lots');
select throws_ok($q$ select * from public.import_items_batch('[{"name":"Ambiguous new","barcode":"ambiguous-backup","content_amount":1,"content_unit":"piece","lots":[
  {"units":2,"frozen_at":"2026-12-18T00:00:00Z","freeze_days":30,"thaw_days":2}
]}]', 'overwrite') $q$, '22023', null, 'explicit state without IDs cannot guess audit identity among identical purchases');
select lives_ok($q$ select * from public.import_items_batch('[{"name":"Explicit fresh","barcode":"freeze-backup","content_amount":1,"content_unit":"piece","lots":[
  {"units":1,"frozen_at":null,"thawed_at":null,"freeze_days":null,"thaw_days":null}
]}]', 'duplicate') $q$, 'explicit nullable fresh state is valid');
select ok((select l.frozen_at is null and l.effective_expiry_date is null from item_lots l join items i on i.id=l.item_id where i.name='Explicit fresh'), 'new fresh restore has no synthetic expiry');

-- Origins are scoped labels, never foreign IDs. Self and missing roots both work.
select * from public.import_items_batch('[{"name":"Split","barcode":"split-backup","content_amount":1,"content_unit":"piece","lots":[
  {"id":"14441444-aaaa-4aaa-8aaa-aaaaaaaaaaaa","origin_lot_id":"14441444-BBBB-4BBB-8BBB-BBBBBBBBBBBB","units":1,"purchased_units":1},
  {"id":"14441444-bbbb-4bbb-8bbb-bbbbbbbbbbbb","origin_lot_id":"14441444-bbbb-4bbb-8bbb-bbbbbbbbbbbb","units":2,"purchased_units":2}
]}]', 'duplicate');
select is((select count(distinct origin_lot_id)::int from item_lots l join items i on i.id=l.item_id where i.barcode='split-backup'), 1, 'split siblings share an origin even when root appears last');
select ok((select bool_or(l.id = l.origin_lot_id) from item_lots l join items i on i.id=l.item_id where i.barcode='split-backup'), 'self origin is remapped to the restored root ID');
select ok(not exists(select 1 from item_lots where id in ('14441444-aaaa-4aaa-8aaa-aaaaaaaaaaaa','14441444-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
  or origin_lot_id='14441444-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), 'new imports never trust supplied UUIDs');

-- Legacy origin omission preserves known grouping when IDs identify split siblings.
create temp table split_backup as select jsonb_build_array(jsonb_build_object(
  'name', i.name, 'barcode', i.barcode, 'content_amount', i.content_amount, 'content_unit', i.content_unit,
  'lots', (select jsonb_agg(to_jsonb(l) - 'origin_lot_id' - 'frozen_at' - 'thawed_at' - 'freeze_days' - 'thaw_days')
    from item_lots l where l.item_id = i.id))) as payload from items i where i.barcode='split-backup';
select * from public.import_items_batch((select payload from split_backup), 'overwrite');
select is((select count(distinct origin_lot_id)::int from item_lots l join items i on i.id=l.item_id where i.barcode='split-backup'), 1, 'legacy overwrite retains split purchase grouping');

-- A purchase root may already be gone; its opaque identity still owns the history.
delete from item_lots where id = origin_lot_id;
select public.set_lot_freezing(l.id, 'frozen', l.updated_at, 30, 2)
  from item_lots l join items i on i.id=l.item_id where i.barcode='split-backup';
create temp table orphan_origin as select l.id, l.origin_lot_id from item_lots l join items i on i.id=l.item_id where i.barcode='split-backup';
update split_backup set payload = (select jsonb_build_array(jsonb_build_object(
  'name', i.name, 'barcode', i.barcode, 'content_amount', i.content_amount, 'content_unit', i.content_unit,
  'lots', (select jsonb_agg(to_jsonb(l)) from item_lots l where l.item_id=i.id)))
  from items i where i.barcode='split-backup');
select * from public.import_items_batch((select payload from split_backup), 'overwrite');
select results_eq($q$ select l.id, l.origin_lot_id from item_lots l join items i on i.id=l.item_id where i.barcode='split-backup' $q$,
  'select id, origin_lot_id from orphan_origin', 'overwrite keeps a deleted root identity');
select public.set_lot_freezing(l.id, 'thawed', l.updated_at, 30, 2)
  from item_lots l join items i on i.id=l.item_id where i.barcode='split-backup';
select public.set_lot_freezing(l.id, 'frozen', l.updated_at, 30, 2)
  from item_lots l join items i on i.id=l.item_id where i.barcode='split-backup';
select is((select count(distinct e.origin_lot_id)::int from lot_freezing_events e join orphan_origin o on o.id=e.lot_id), 1,
  'post-restore refreeze remains one rescued purchase when the root is gone');

select set_config('request.jwt.claims', '{"sub":"14441444-2222-4222-8222-222222222222","role":"authenticated"}', true);
select is((select count(*)::int from lot_freezing_events), 0, 'foreign household cannot read audit history');
select * from public.import_items_batch((select payload from backup), 'overwrite');
select is((select count(*)::int from items), 1, 'foreign barcode creates only an item in the current household');
select ok((select l.id <> s.id from item_lots l cross join saved_lot s), 'foreign lot ID cannot be reused');
select is((select count(*)::int from lot_freezing_events), 0, 'foreign import fabricates no history');

reset role;
insert into auth.mfa_factors (id,user_id,factor_type,status,created_at,updated_at) values
 ('14441444-3333-4333-8333-333333333333','14441444-1111-4111-8111-111111111111','totp','verified',now(),now());
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"14441444-1111-4111-8111-111111111111","role":"authenticated","aal":"aal1"}', true);
select throws_ok($q$ select * from public.import_items_batch((select payload from backup), 'overwrite') $q$, '42501', null, 'MFA remains enforced on restore');
select * from finish();
rollback;
