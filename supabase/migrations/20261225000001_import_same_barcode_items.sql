-- #1464: items may share a barcode ("register as a new item"), so matching by
-- barcode alone could swap two items on overwrite and lose one on skip.
-- Each household item is now matched at most once per import: by lot ID first,
-- then by name, then in a fixed order.
create or replace function public.import_items_batch(p_items jsonb, p_duplicate_strategy text)
returns table (item_id uuid, action text)
language plpgsql security invoker set search_path = public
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
  v_old_lot jsonb;
  v_matches jsonb;
  v_legacy_freezing boolean;
  v_had_freezing boolean;
  v_has_legacy_lots boolean;
  v_lots jsonb;
  v_id_map jsonb;
  v_origin_map jsonb;
  v_known_origins jsonb;
  v_source_id text;
  v_source_origin text;
  v_target_id uuid;
  v_known_origin text;
  v_household_id uuid := private.current_household_id();
  v_item_index bigint;
  v_used_ids uuid[] := '{}';
  v_repeated_barcodes text[];
begin
  if p_duplicate_strategy not in ('skip', 'overwrite', 'duplicate') then
    raise exception 'invalid duplicate strategy: %', p_duplicate_strategy using errcode = 'HK004';
  end if;
  perform set_config('housekeeper.allow_purchased_units_restore', 'on', true);
  select coalesce(array_agg(r.barcode), '{}') into v_repeated_barcodes
  from (
    select b.item ->> 'barcode' as barcode from jsonb_array_elements(p_items) b(item)
    where b.item ->> 'barcode' is not null
    group by 1 having count(*) > 1
  ) r;
  for v_item, v_item_index in select e.item, e.position from jsonb_array_elements(p_items) with ordinality as e(item, position) order by e.position
  loop
    v_barcode := v_item ->> 'barcode';
    v_existing_id := null;
    if v_barcode is not null and p_duplicate_strategy <> 'duplicate' then
      select i.id into v_existing_id from items i
      cross join lateral (
        select
          i.name = v_item ->> 'name' as same_name,
          exists (
            select 1 from item_lots l join jsonb_array_elements(v_item -> 'lots') b(lot)
              on (b.lot ->> 'id')::uuid = l.id
            where l.item_id = i.id
          ) as same_lots
      ) m
      where i.household_id = v_household_id and i.barcode = v_barcode and i.deleted_at is null
        and i.id <> all (v_used_ids)
        -- Leave a row alone when another backup item with this barcode is its better match.
        and (m.same_lots or not (v_barcode = any (v_repeated_barcodes)) or not exists (
          select 1 from jsonb_array_elements(p_items) with ordinality as o(item, position)
          where o.position <> v_item_index and o.item ->> 'barcode' = v_barcode
            and (
              (not m.same_name and o.item ->> 'name' = i.name)
              or exists (
                select 1 from item_lots l join jsonb_array_elements(o.item -> 'lots') b(lot)
                  on (b.lot ->> 'id')::uuid = l.id
                where l.item_id = i.id
              )
            )
        ))
      order by m.same_lots desc, m.same_name desc, i.created_at, i.id
      limit 1 for update of i;
    end if;
    if v_existing_id is not null then
      v_used_ids := v_used_ids || v_existing_id;
    end if;
    if v_existing_id is not null and p_duplicate_strategy = 'skip' then
      item_id := v_existing_id; action := 'skipped'; return next; continue;
    end if;

    select coalesce(jsonb_agg(to_jsonb(l) order by l.created_at, l.id), '[]'::jsonb)
    into v_old_lots from item_lots l where l.item_id = v_existing_id;
    v_had_freezing := exists (select 1 from jsonb_array_elements(v_old_lots) o where o ->> 'frozen_at' is not null);
    v_has_legacy_lots := false;
    v_lots := '[]'::jsonb;
    v_id_map := '{}'::jsonb;
    v_origin_map := '{}'::jsonb;
    v_known_origins := '{}'::jsonb;

    -- Plan the whole replacement first so origins may refer to later or deleted lots.
    for v_lot in select * from jsonb_array_elements(v_item -> 'lots')
    loop
      v_source_id := (v_lot ->> 'id')::uuid::text;
      v_source_origin := (v_lot ->> 'origin_lot_id')::uuid::text;
      if not coalesce(isfinite((v_lot ->> 'frozen_at')::timestamptz), true)
        or not coalesce(isfinite((v_lot ->> 'thawed_at')::timestamptz), true) then
        raise exception 'Invalid freezing timestamp' using errcode = '22023';
      end if;
      v_store_name := nullif(trim(v_lot ->> 'store_name'), '');
      v_purchased_units := (v_lot ->> 'purchased_units')::int;
      v_legacy_freezing := not (v_lot ?| array['frozen_at', 'thawed_at', 'freeze_days', 'thaw_days']);
      v_has_legacy_lots := v_has_legacy_lots or v_legacy_freezing;
      -- Prefer the exported ID; metadata is the only recovery path for older backups.
      select coalesce(jsonb_agg(o.lot || jsonb_build_object('position', o.position)), '[]'::jsonb)
      into v_matches
      from jsonb_array_elements(v_old_lots) with ordinality as o(lot, position)
      where o.lot ->> 'id' = v_source_id;
      if jsonb_array_length(v_matches) = 0 then
        select coalesce(jsonb_agg(o.lot || jsonb_build_object('position', o.position) order by o.position), '[]'::jsonb)
        into v_matches
        from jsonb_array_elements(v_old_lots) with ordinality as o(lot, position)
        where (o.lot ->> 'unit_price')::int is not distinct from (v_lot ->> 'unit_price')::int
          and (o.lot ->> 'purchase_date')::date is not distinct from (v_lot ->> 'purchase_date')::date
          and (o.lot ->> 'expiry_date')::date is not distinct from (v_lot ->> 'expiry_date')::date
          and (not v_lot ? 'store_name' or o.lot ->> 'store_name' is not distinct from v_store_name)
          -- Explicit matches must remain available regardless of backup array order.
          and not exists (
            select 1 from jsonb_array_elements(v_item -> 'lots') b(lot)
            where (b.lot ->> 'id')::uuid::text = o.lot ->> 'id'
          );
      end if;
      if v_had_freezing and (jsonb_array_length(v_matches) > 1
        or (v_legacy_freezing and jsonb_array_length(v_matches) = 0)) then
        raise exception 'Cannot safely match legacy freezing state; use a current backup or skip this item' using errcode = '22023';
      end if;
      v_old_lot := v_matches -> 0;
      if v_old_lot is not null then
        v_old_lot_index := (v_old_lot ->> 'position')::int - 1;
        v_old_lots := v_old_lots - v_old_lot_index;
        if v_purchased_units is null then
          v_purchased_units := (v_old_lot ->> 'purchased_units')::int;
        end if;
        if v_legacy_freezing then
          v_lot := v_lot || jsonb_build_object(
            'frozen_at', v_old_lot -> 'frozen_at', 'thawed_at', v_old_lot -> 'thawed_at',
            'freeze_days', v_old_lot -> 'freeze_days', 'thaw_days', v_old_lot -> 'thaw_days'
          );
        end if;
      end if;

      v_target_id := coalesce((v_old_lot ->> 'id')::uuid, gen_random_uuid());
      v_source_origin := coalesce(v_source_origin, v_source_id, v_target_id::text);
      if v_source_id is not null then
        if v_id_map ? v_source_id then
          raise exception 'Duplicate backup lot ID' using errcode = '22023';
        end if;
        v_id_map := v_id_map || jsonb_build_object(v_source_id, v_target_id);
      end if;
      if v_old_lot is not null then
        v_known_origin := coalesce(v_old_lot ->> 'origin_lot_id', v_old_lot ->> 'id');
        if v_known_origins ? v_source_origin and v_known_origins ->> v_source_origin <> v_known_origin then
          raise exception 'Backup would merge distinct known purchases' using errcode = '22023';
        end if;
        v_known_origins := v_known_origins || jsonb_build_object(v_source_origin, v_known_origin);
      end if;
      v_lots := v_lots || jsonb_build_array(v_lot || jsonb_build_object(
        'id', v_target_id, 'user_id', coalesce((v_old_lot ->> 'user_id')::uuid, auth.uid()),
        'purchased_units', v_purchased_units, '_source_origin', v_source_origin,
        '_has_origin', coalesce(v_lot ->> 'origin_lot_id', v_old_lot ->> 'origin_lot_id') is not null
      ));
    end loop;
    if v_has_legacy_lots and exists (select 1 from jsonb_array_elements(v_old_lots) o where o ->> 'frozen_at' is not null) then
      raise exception 'Legacy backup would discard known freezing state; use a current backup or skip this item' using errcode = '22023';
    end if;

    if v_existing_id is not null then
      delete from item_lots where item_lots.item_id = v_existing_id;
      v_new_item_id := v_existing_id;
    else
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
      v_used_ids := v_used_ids || v_new_item_id;

    end if;

    for v_lot in select * from jsonb_array_elements(v_lots)
    loop
      v_source_origin := v_lot ->> '_source_origin';
      if not v_origin_map ? v_source_origin then
        v_origin_map := v_origin_map || jsonb_build_object(v_source_origin,
          coalesce(v_known_origins ->> v_source_origin, v_id_map ->> v_source_origin, gen_random_uuid()::text));
      end if;
      v_lot := v_lot || jsonb_build_object('origin_lot_id',
        case when (v_lot ->> '_has_origin')::boolean then v_origin_map ->> v_source_origin else null end);
      v_store_name := nullif(trim(v_lot ->> 'store_name'), '');
      insert into item_lots (
        id, user_id, item_id, units, purchased_units, opened_remaining, unit_price, purchase_date,
        expiry_date, store_name, opened_at, frozen_at, thawed_at, freeze_days, thaw_days, origin_lot_id
      )
      values (
        (v_lot ->> 'id')::uuid,
        (v_lot ->> 'user_id')::uuid,
        v_new_item_id,
        (v_lot ->> 'units')::int,
        (v_lot ->> 'purchased_units')::int,
        (v_lot ->> 'opened_remaining')::numeric,
        (v_lot ->> 'unit_price')::int,
        (v_lot ->> 'purchase_date')::date,
        (v_lot ->> 'expiry_date')::date,
        v_store_name,
        (v_lot ->> 'opened_at')::timestamptz,
        (v_lot ->> 'frozen_at')::timestamptz,
        (v_lot ->> 'thawed_at')::timestamptz,
        (v_lot ->> 'freeze_days')::int,
        (v_lot ->> 'thaw_days')::int,
        (v_lot ->> 'origin_lot_id')::uuid
      );

    end loop;
    if v_existing_id is not null then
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

    end if;
    item_id := v_new_item_id;
    action := case when v_existing_id is null then 'created' else 'updated' end;
    return next;
  end loop;
  perform set_config('housekeeper.allow_purchased_units_restore', 'off', true);
end;
$$;
revoke all on function public.import_items_batch(jsonb, text) from public, anon;
grant execute on function public.import_items_batch(jsonb, text) to authenticated;
