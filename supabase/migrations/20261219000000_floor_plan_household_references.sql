-- #1390: 間取り（floor_plans）自体は作成者ごとのままにしつつ、配置する保管場所・
-- アイテムは「同じ世帯の行」なら選べるようにする。
--
-- 20261002010749 以降、storage_locations / items は世帯で共有され、画面には
-- 他のメンバーが作った行も出る。ところが 20260812000006 の RLS は参照先に
-- `location.user_id = auth.uid()` / `item.user_id = auth.uid()`（作成者が自分）を
-- 求めていたため、他のメンバーが作った「冷蔵庫」「牛乳」を自分の間取りに置くと
-- 42501 で保存できなかった。
--
-- 参照先の条件を `household_id = private.current_household_id()` に置き換える。
-- マーカー・配置の行そのものと、間取りの所有者条件（auth.uid()）は変えない。

drop policy if exists "floor_plan_storage_location_markers_owner_all"
  on public.floor_plan_storage_location_markers;

create policy "floor_plan_storage_location_markers_owner_all"
  on public.floor_plan_storage_location_markers
  for all to authenticated
  using (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.floor_plans plan
      where plan.id = floor_plan_storage_location_markers.floor_plan_id
        and plan.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.storage_locations location
      where location.id = floor_plan_storage_location_markers.storage_location_id
        and location.household_id = (select private.current_household_id())
    )
  )
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.floor_plans plan
      where plan.id = floor_plan_storage_location_markers.floor_plan_id
        and plan.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.storage_locations location
      where location.id = floor_plan_storage_location_markers.storage_location_id
        and location.household_id = (select private.current_household_id())
    )
  );

drop policy if exists "floor_plan_item_placements_owner_all"
  on public.floor_plan_item_placements;

create policy "floor_plan_item_placements_owner_all"
  on public.floor_plan_item_placements
  for all to authenticated
  using (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.floor_plans plan
      where plan.id = floor_plan_item_placements.floor_plan_id
        and plan.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.items item
      where item.id = floor_plan_item_placements.item_id
        and item.household_id = (select private.current_household_id())
    )
  )
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.floor_plans plan
      where plan.id = floor_plan_item_placements.floor_plan_id
        and plan.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.items item
      where item.id = floor_plan_item_placements.item_id
        and item.household_id = (select private.current_household_id())
    )
  );
