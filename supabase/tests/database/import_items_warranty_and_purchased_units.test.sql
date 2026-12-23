-- #1435: import_items_batch restores warranty_until and purchased_units
-- for both new and legacy backups, validates invalid quantities, and keeps
-- normal item_lots insert/update trigger behavior unchanged.
begin;

select plan(25);

insert into auth.users (id, email)
values ('e1e1e1e1-e1e1-e1e1-e1e1-e1e1e1e1e1e1', 'import-restore@example.com');

select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'e1e1e1e1-e1e1-e1e1-e1e1-e1e1e1e1e1e1', 'role', 'authenticated')::text,
  true
);

set local role authenticated;

-- 1. New format (add / created): restores warranty_until and purchased_units > units
select is(
  (select action from public.import_items_batch(
    '[{
      "name": "電気ケトル",
      "barcode": "4901435000001",
      "content_amount": 1,
      "content_unit": "台",
      "warranty_until": "2028-03-31",
      "lots": [
        { "units": 2, "purchased_units": 10, "unit_price": 5000, "purchase_date": "2026-04-01" }
      ]
    }]'::jsonb,
    'skip'
  )),
  'created',
  'new format: creates item with warranty_until and purchased_units'
);

select is(
  (select warranty_until from public.items where barcode = '4901435000001' and deleted_at is null),
  '2028-03-31'::date,
  'new format (created): warranty_until is restored'
);

select is(
  (select l.units from public.item_lots l
    join public.items i on i.id = l.item_id
    where i.barcode = '4901435000001' and i.deleted_at is null),
  2,
  'new format (created): lot units is restored'
);

select is(
  (select l.purchased_units from public.item_lots l
    join public.items i on i.id = l.item_id
    where i.barcode = '4901435000001' and i.deleted_at is null),
  10,
  'new format (created): lot purchased_units is restored (> units)'
);

-- 2. Old format (overwrite): missing warranty_until key preserves existing warranty_until;
--    missing purchased_units keeps the value of the matching existing lot
select is(
  (select action from public.import_items_batch(
    '[{
      "name": "電気ケトル（旧バックアップ上書き）",
      "barcode": "4901435000001",
      "content_amount": 1,
      "content_unit": "台",
      "lots": [
        { "units": 3, "unit_price": 5000, "purchase_date": "2026-04-01" }
      ]
    }]'::jsonb,
    'overwrite'
  )),
  'updated',
  'old format (overwrite): updates existing item'
);

select is(
  (select warranty_until from public.items where barcode = '4901435000001' and deleted_at is null),
  '2028-03-31'::date,
  'old format (overwrite): preserves existing warranty_until when key is absent'
);

select is(
  (select l.purchased_units from public.item_lots l
    join public.items i on i.id = l.item_id
    where i.barcode = '4901435000001' and i.deleted_at is null),
  10,
  'old format (overwrite): keeps purchased_units of the matching existing lot'
);

-- 3. New format (overwrite): updates warranty_until and purchased_units, and allows explicit null
select is(
  (select action from public.import_items_batch(
    '[{
      "name": "電気ケトル（新バックアップ上書き）",
      "barcode": "4901435000001",
      "content_amount": 1,
      "content_unit": "台",
      "warranty_until": "2029-12-31",
      "lots": [
        { "units": 1, "purchased_units": 6, "unit_price": 5000, "purchase_date": "2026-04-01" }
      ]
    }]'::jsonb,
    'overwrite'
  )),
  'updated',
  'new format (overwrite): updates existing item'
);

select is(
  (select warranty_until from public.items where barcode = '4901435000001' and deleted_at is null),
  '2029-12-31'::date,
  'new format (overwrite): updates warranty_until'
);

select is(
  (select l.purchased_units from public.item_lots l
    join public.items i on i.id = l.item_id
    where i.barcode = '4901435000001' and i.deleted_at is null),
  6,
  'new format (overwrite): restores purchased_units'
);

-- Explicit warranty_until: null clears existing warranty_until
select lives_ok(
  $$select * from public.import_items_batch(
    '[{
      "name": "電気ケトル（保証期限クリア）",
      "barcode": "4901435000001",
      "content_amount": 1,
      "content_unit": "台",
      "warranty_until": null,
      "lots": [
        { "units": 1, "purchased_units": 6 }
      ]
    }]'::jsonb,
    'overwrite'
  )$$,
  'new format (overwrite): explicit warranty_until null succeeds'
);

select is(
  (select warranty_until from public.items where barcode = '4901435000001' and deleted_at is null),
  null::date,
  'new format (overwrite): explicit warranty_until null clears existing value'
);

-- 4. Old format (add / created): missing keys default to null / units
select * from public.import_items_batch(
  '[{
    "name": "旧形式の新規アイテム",
    "barcode": "4901435000002",
    "content_amount": 1,
    "content_unit": "個",
    "lots": [{ "units": 4 }]
  }]'::jsonb,
  'skip'
);

select is(
  (select l.purchased_units from public.item_lots l
    join public.items i on i.id = l.item_id
    where i.barcode = '4901435000002' and i.deleted_at is null),
  4,
  'old format (created): defaults purchased_units to units'
);

-- 5. A failure anywhere in the batch rolls back earlier overwrites
select throws_ok(
  format($$select * from public.import_items_batch(
    '[{"name": "上書き", "barcode": "4901435000001", "content_amount": 1, "content_unit": "台",
       "lots": [{ "units": 0, "purchased_units": 0 }]},
      {"name": "不正", "content_amount": 1, "content_unit": "個",
       "lots": [{ "units": 1, "purchased_units": %s }]}]'::jsonb,
    'overwrite'
  )$$, bad.value),
  bad.code,
  null,
  'rejects purchased_units ' || bad.value
)
from (values ('-1', '23514'), ('1.5', '22P02'), ('"abc"', '22P02')) as bad(value, code);

select results_eq(
  $$select i.name, l.units, l.purchased_units from public.item_lots l
    join public.items i on i.id = l.item_id where i.barcode = '4901435000001'$$,
  $$values ('電気ケトル（保証期限クリア）'::text, 1, 6)$$,
  'a failed batch leaves the existing item and lots untouched'
);

-- 6. Normal lot INSERT/UPDATE trigger behavior is unchanged outside import_items_batch
insert into public.item_lots (user_id, item_id, units, purchased_units)
values (
  'e1e1e1e1-e1e1-e1e1-e1e1-e1e1e1e1e1e1',
  (select id from public.items where barcode = '4901435000002' and deleted_at is null),
  2,
  99
);

select is(
  (select purchased_units from public.item_lots
    where item_id = (select id from public.items where barcode = '4901435000002' and deleted_at is null)
      and units = 2),
  2,
  'normal insert trigger still overwrites purchased_units with units'
);

update public.item_lots
set purchased_units = 50
where item_id = (select id from public.items where barcode = '4901435000002' and deleted_at is null)
  and units = 2;

select is(
  (select purchased_units from public.item_lots
    where item_id = (select id from public.items where barcode = '4901435000002' and deleted_at is null)
      and units = 2),
  2,
  'normal update trigger still preserves original purchased_units'
);

-- 7. Export-shaped round trip after stock changes: 10 bought / 2 left, and 2 bought / raised to 5
select * from public.import_items_batch(
  '[{"name": "往復", "barcode": "4901435000003", "content_amount": 1, "content_unit": "個",
     "warranty_until": "2028-03-31",
     "lots": [{ "units": 10, "unit_price": 100, "purchase_date": "2026-04-01", "store_name": "A" },
              { "units": 2, "unit_price": 200, "purchase_date": "2026-05-01", "store_name": "B" }]}]'::jsonb,
  'skip'
);
update public.item_lots l set units = case l.unit_price when 100 then 2 else 5 end
from public.items i where i.id = l.item_id and i.barcode = '4901435000003';

create temp table backup as
select jsonb_build_array(jsonb_build_object(
  'name', i.name, 'barcode', i.barcode, 'content_amount', i.content_amount,
  'content_unit', i.content_unit, 'warranty_until', i.warranty_until,
  'lots', (select jsonb_agg(jsonb_build_object(
    'units', l.units, 'purchased_units', l.purchased_units, 'unit_price', l.unit_price,
    'purchase_date', l.purchase_date, 'expiry_date', l.expiry_date, 'store_name', l.store_name
  ) order by l.unit_price) from public.item_lots l where l.item_id = i.id)
)) as items
from public.items i where i.barcode = '4901435000003';

select * from public.import_items_batch((select items from backup), 'overwrite');
select results_eq(
  $$select l.units, l.purchased_units, i.warranty_until from public.item_lots l
    join public.items i on i.id = l.item_id where i.barcode = '4901435000003' order by l.unit_price$$,
  $$values (2, 10, '2028-03-31'::date), (5, 2, '2028-03-31'::date)$$,
  'overwrite round trip keeps purchased_units, even when units was raised above it'
);

select * from public.import_items_batch((select items from backup), 'duplicate');
select results_eq(
  $$select l.units, l.purchased_units, count(*)::int from public.item_lots l
    join public.items i on i.id = l.item_id where i.barcode = '4901435000003'
    group by 1, 2 order by 1$$,
  $$values (2, 10, 2), (5, 2, 2)$$,
  'duplicate round trip restores purchased_units on the new item'
);

-- 8. Legacy lots: identical purchases are paired one-to-one, unmatched lots fall back to units
select * from public.import_items_batch(
  '[{"name": "同一ロット", "barcode": "4901435000004", "content_amount": 1, "content_unit": "個",
     "lots": [{ "units": 1, "purchased_units": 8, "unit_price": 100 }]}]'::jsonb,
  'skip'
);
select * from public.import_items_batch(
  '[{"name": "同一ロット", "barcode": "4901435000004", "content_amount": 1, "content_unit": "個",
     "lots": [{ "units": 1, "unit_price": 100 }, { "units": 3, "unit_price": 100 },
              { "units": 4, "unit_price": 999 }]}]'::jsonb,
  'overwrite'
);
select results_eq(
  $$select l.units, l.purchased_units from public.item_lots l
    join public.items i on i.id = l.item_id where i.barcode = '4901435000004' order by l.units$$,
  $$values (1, 8), (3, 3), (4, 4)$$,
  'legacy overwrite reuses each existing lot once and otherwise defaults to units'
);

-- 9. Overwrite never touches another household's item with the same barcode
reset role;
insert into auth.users (id, email)
values ('e2e2e2e2-e2e2-e2e2-e2e2-e2e2e2e2e2e2', 'import-restore-other@example.com');
select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'e2e2e2e2-e2e2-e2e2-e2e2-e2e2e2e2e2e2', 'role', 'authenticated')::text,
  true
);
set local role authenticated;

select is(
  (select action from public.import_items_batch(
    '[{"name": "他世帯", "barcode": "4901435000001", "content_amount": 1, "content_unit": "個",
       "lots": [{ "units": 7 }]}]'::jsonb,
    'overwrite'
  )),
  'created',
  'overwrite ignores another household''s item with the same barcode'
);

reset role;
select results_eq(
  $$select l.units, l.purchased_units from public.item_lots l
    join public.items i on i.id = l.item_id
    where i.barcode = '4901435000001' and i.user_id = 'e1e1e1e1-e1e1-e1e1-e1e1-e1e1e1e1e1e1'$$,
  $$values (1, 6)$$,
  'the other household keeps its lots'
);

select is(
  has_function_privilege('anon', 'public.import_items_batch(jsonb, text)', 'execute'),
  false,
  'anon cannot execute import_items_batch'
);

select * from finish();
rollback;
