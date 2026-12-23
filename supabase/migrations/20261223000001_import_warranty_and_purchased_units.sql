-- #1435: JSON バックアップの復元で warranty_until と purchased_units を戻す。
-- import_items_batch のそれ以外の動作は 20261005000002 から変えていない。
--
-- purchased_units は import_items_batch の実行中（トランザクションローカルの設定が
-- 'on' の間）だけ指定値を受け入れる。通常の INSERT では units に固定し、UPDATE では
-- 変更させない。負数は item_lots_purchased_units_check が拒否する。残量を編集で増やした
-- ロットは purchased_units < units になり得るため、そのまま復元する。
-- 冷凍状態の復元は対象外。

create or replace function public.preserve_item_lot_purchased_units()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.purchased_units is null
       or current_setting('housekeeper.allow_purchased_units_restore', true) is distinct from 'on' then
      new.purchased_units := new.units;
    end if;
  else
    new.purchased_units := old.purchased_units;
  end if;
  return new;
end;
$$;

create or replace function public.import_items_batch(p_items jsonb, p_duplicate_strategy text)
returns table (item_id uuid, action text)
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_item jsonb;
  v_lot jsonb;
  v_barcode text;
  v_existing_id uuid;
  v_new_item_id uuid;
  v_store_name text;
  v_old_lots jsonb;
  v_old_lot_index int;
  v_purchased_units int;
  v_household_id uuid := private.current_household_id();
begin
  if p_duplicate_strategy not in ('skip', 'overwrite', 'duplicate') then
    raise exception 'invalid duplicate strategy: %', p_duplicate_strategy using errcode = 'HK004';
  end if;

  perform set_config('housekeeper.allow_purchased_units_restore', 'on', true);

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_barcode := v_item ->> 'barcode';
    v_existing_id := null;

    if v_barcode is not null then
      -- Re-queried on every iteration within the same transaction, so an
      -- item created earlier in this same batch is already visible here
      -- (read-your-own-writes) and correctly caught as a duplicate.
      select id into v_existing_id
      from items
      where household_id = v_household_id and barcode = v_barcode and deleted_at is null
      limit 1;
    end if;

    if v_existing_id is not null and p_duplicate_strategy = 'skip' then
      item_id := v_existing_id;
      action := 'skipped';
      return next;
      continue;
    end if;

    if v_existing_id is not null and p_duplicate_strategy = 'overwrite' then
      -- 数量・期限・開封残量はロット単位で管理されているため、items 行を
      -- 直接上書きするのではなく既存ロットを入れ替えてから反映する。
      select coalesce(jsonb_agg(to_jsonb(l) order by l.created_at, l.id), '[]'::jsonb)
      into v_old_lots
      from item_lots l
      where l.item_id = v_existing_id;

      delete from item_lots
      where item_lots.item_id = v_existing_id;

      for v_lot in select * from jsonb_array_elements(v_item -> 'lots')
      loop
        v_store_name := nullif(trim(v_lot ->> 'store_name'), '');
        v_purchased_units := (v_lot ->> 'purchased_units')::int;
        if v_purchased_units is null then
          -- purchased_units を持たない古いバックアップ: 同じ購入とみなせる既存ロットの値を
          -- 引き継ぐ。1つの既存ロットは1回だけ使い、無ければトリガーが units を入れる。
          select (o.lot ->> 'purchased_units')::int, o.position::int - 1
          into v_purchased_units, v_old_lot_index
          from jsonb_array_elements(v_old_lots) with ordinality as o(lot, position)
          where (o.lot ->> 'unit_price')::int is not distinct from (v_lot ->> 'unit_price')::int
            and (o.lot ->> 'purchase_date')::date is not distinct from (v_lot ->> 'purchase_date')::date
            and (o.lot ->> 'expiry_date')::date is not distinct from (v_lot ->> 'expiry_date')::date
            and (not v_lot ? 'store_name' or o.lot ->> 'store_name' is not distinct from v_store_name)
          order by o.position
          limit 1;
          if found then
            v_old_lots := v_old_lots - v_old_lot_index;
          end if;
        end if;
        insert into item_lots (
          user_id, item_id, units, purchased_units, opened_remaining, unit_price, purchase_date,
          expiry_date, store_name, opened_at
        )
        values (
          auth.uid(),
          v_existing_id,
          (v_lot ->> 'units')::int,
          v_purchased_units,
          (v_lot ->> 'opened_remaining')::numeric,
          (v_lot ->> 'unit_price')::int,
          (v_lot ->> 'purchase_date')::date,
          (v_lot ->> 'expiry_date')::date,
          v_store_name,
          (v_lot ->> 'opened_at')::timestamptz
        );
      end loop;

      -- item_type/warranty_until/days_use_after_opening/reorder_lead_days/pin_x/pin_y は今回
      -- 追加した項目のため、これらのキーを持たない古い形式のバックアップ
      -- （このマイグレーション以前にエクスポートされた JSON）を overwrite で
      -- 取り込むと、キーが存在せず NULL 評価されて既存の設定値が消えてしまう。
      -- `?` 演算子でキーの有無を見て、キーが無ければ既存値を維持する（キーが
      -- あって値が null の場合は itemsToJSON の仕様通り「上書きで解除」を
      -- 尊重し、coalesce ではなく既存値を明示的に null にする）。
      update items
      set
        name = v_item ->> 'name',
        content_amount = (v_item ->> 'content_amount')::numeric,
        content_unit = v_item ->> 'content_unit',
        expiry_type = v_item ->> 'expiry_type',
        warranty_until = case
          when v_item ? 'warranty_until' then (v_item ->> 'warranty_until')::date
          else items.warranty_until
        end,
        item_type = case when v_item ? 'item_type' then v_item ->> 'item_type' else items.item_type end,
        notes = v_item ->> 'notes',
        minimum_stock = (v_item ->> 'minimum_stock')::int,
        auto_reorder = coalesce((v_item ->> 'auto_reorder')::boolean, false),
        reorder_threshold = (v_item ->> 'reorder_threshold')::int,
        days_use_after_opening = case
          when v_item ? 'days_use_after_opening' then (v_item ->> 'days_use_after_opening')::int
          else items.days_use_after_opening
        end,
        reorder_lead_days = case
          when v_item ? 'reorder_lead_days' then (v_item ->> 'reorder_lead_days')::int
          else items.reorder_lead_days
        end,
        pin_x = case when v_item ? 'pin_x' then (v_item ->> 'pin_x')::numeric else items.pin_x end,
        pin_y = case when v_item ? 'pin_y' then (v_item ->> 'pin_y')::numeric else items.pin_y end
      where id = v_existing_id and household_id = v_household_id;

      item_id := v_existing_id;
      action := 'updated';
      return next;
      continue;
    end if;

    -- "duplicate"（既存があっても新規として追加）または重複なし: 新規作成する。
    insert into items (
      user_id, name, barcode, content_amount, content_unit, expiry_type, warranty_until, item_type,
      notes, minimum_stock, auto_reorder, reorder_threshold, days_use_after_opening,
      reorder_lead_days, pin_x, pin_y
    )
    values (
      auth.uid(),
      v_item ->> 'name',
      v_barcode,
      (v_item ->> 'content_amount')::numeric,
      v_item ->> 'content_unit',
      v_item ->> 'expiry_type',
      (v_item ->> 'warranty_until')::date,
      v_item ->> 'item_type',
      v_item ->> 'notes',
      (v_item ->> 'minimum_stock')::int,
      coalesce((v_item ->> 'auto_reorder')::boolean, false),
      (v_item ->> 'reorder_threshold')::int,
      (v_item ->> 'days_use_after_opening')::int,
      (v_item ->> 'reorder_lead_days')::int,
      (v_item ->> 'pin_x')::numeric,
      (v_item ->> 'pin_y')::numeric
    )
    returning id into v_new_item_id;

    for v_lot in select * from jsonb_array_elements(v_item -> 'lots')
    loop
      v_store_name := nullif(trim(v_lot ->> 'store_name'), '');
      insert into item_lots (
        user_id, item_id, units, purchased_units, opened_remaining, unit_price, purchase_date,
        expiry_date, store_name, opened_at
      )
      values (
        auth.uid(),
        v_new_item_id,
        (v_lot ->> 'units')::int,
        (v_lot ->> 'purchased_units')::int,
        (v_lot ->> 'opened_remaining')::numeric,
        (v_lot ->> 'unit_price')::int,
        (v_lot ->> 'purchase_date')::date,
        (v_lot ->> 'expiry_date')::date,
        v_store_name,
        (v_lot ->> 'opened_at')::timestamptz
      );
    end loop;

    item_id := v_new_item_id;
    action := 'created';
    return next;
  end loop;

  perform set_config('housekeeper.allow_purchased_units_restore', 'off', true);
end;
$$;

revoke all on function public.import_items_batch(jsonb, text) from public, anon;
grant execute on function public.import_items_batch(jsonb, text) to authenticated;
