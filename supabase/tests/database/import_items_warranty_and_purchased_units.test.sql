-- #1435: import_items_batch restores warranty_until and purchased_units
-- for both new and legacy backups, validates invalid quantities, and keeps
-- normal item_lots insert/update trigger behavior unchanged.
begin;

select plan(17);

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
--    missing purchased_units defaults to units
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
  3,
  'old format (overwrite): defaults purchased_units to units when key is absent'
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
select is(
  (select l.purchased_units from public.item_lots l
    join public.items i on i.id = l.item_id
    where i.id = (
      select item_id from public.import_items_batch(
        '[{
          "name": "旧形式の新規アイテム",
          "barcode": "4901435000002",
          "content_amount": 1,
          "content_unit": "個",
          "lots": [{ "units": 4 }]
        }]'::jsonb,
        'skip'
      )
    )),
  4,
  'old format (created): defaults purchased_units to units'
);

-- 5. Validation errors: negative purchased_units and purchased_units < units
select throws_ok(
  $$select * from public.import_items_batch(
    '[{
      "name": "不正な購入数量（負数）",
      "content_amount": 1,
      "content_unit": "個",
      "lots": [{ "units": 1, "purchased_units": -1 }]
    }]'::jsonb,
    'skip'
  )$$,
  '22023',
  null,
  'rejects negative purchased_units'
);

select throws_ok(
  $$select * from public.import_items_batch(
    '[{
      "name": "不正な購入数量（残量未満）",
      "content_amount": 1,
      "content_unit": "個",
      "lots": [{ "units": 5, "purchased_units": 3 }]
    }]'::jsonb,
    'skip'
  )$$,
  '22023',
  null,
  'rejects purchased_units smaller than units'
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

select * from finish();
rollback;
