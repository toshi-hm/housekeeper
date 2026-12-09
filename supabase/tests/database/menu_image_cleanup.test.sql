-- 献立レシピ画像の孤立オブジェクト掃除（docs/specs/features/agent-menu.md §4.6）。
-- list_orphan_menu_images の抽出条件と権限、cron ジョブの登録。
begin;

select plan(8);

insert into auth.users (id, email) values
  ('b0000000-0000-0000-0000-00000000000a', 'menu-cleanup-a@example.com');

create temp table cleanup_ids (household_id uuid);
insert into cleanup_ids
select household_id from public.household_members where user_id = 'b0000000-0000-0000-0000-00000000000a';

insert into public.menu_recipes (id, user_id, planned_date, meal_slot, name, image_path)
select
  'b0000000-0000-0000-0000-0000000000a1',
  'b0000000-0000-0000-0000-00000000000a',
  '2026-12-09', 'dinner', '鮭の塩焼き',
  household_id::text || '/b0000000-0000-0000-0000-0000000000a1/11111111-1111-4111-8111-111111111111.webp'
from cleanup_ids;

-- item-images はダッシュボードで作る運用のためテスト環境には無い（rls_household_storage.test.sql と同じく用意する）
insert into storage.buckets (id, name, public)
values ('item-images', 'item-images', false)
on conflict (id) do nothing;

insert into storage.objects (bucket_id, name, owner_id, created_at)
select bucket_id, (select household_id::text from cleanup_ids) || name, 'b0000000-0000-0000-0000-00000000000a', created_at
from (values
  -- 参照中（古くても消さない）
  ('menu-images', '/b0000000-0000-0000-0000-0000000000a1/11111111-1111-4111-8111-111111111111.webp', now() - interval '3 days'),
  -- 参照なし・古い → 対象
  ('menu-images', '/b0000000-0000-0000-0000-0000000000a1/22222222-2222-4222-8222-222222222222.webp', now() - interval '50 hours'),
  ('menu-images', '/b0000000-0000-0000-0000-0000000000a9/33333333-3333-4333-8333-333333333333.jpg', now() - interval '30 hours'),
  -- 参照なし・新しい（アップロード直後の可能性）→ 対象外
  ('menu-images', '/b0000000-0000-0000-0000-0000000000a1/44444444-4444-4444-8444-444444444444.webp', now() - interval '1 hour'),
  -- 別バケット → 対象外
  ('item-images', '/b0000000-0000-0000-0000-0000000000a1.webp', now() - interval '3 days')
) as v(bucket_id, name, created_at);

select is(
  (select array_agg(name order by name) from public.list_orphan_menu_images()),
  array[
    (select household_id::text from cleanup_ids) || '/b0000000-0000-0000-0000-0000000000a1/22222222-2222-4222-8222-222222222222.webp',
    (select household_id::text from cleanup_ids) || '/b0000000-0000-0000-0000-0000000000a9/33333333-3333-4333-8333-333333333333.jpg'
  ],
  'lists only unreferenced menu-images objects older than the grace period'
);

select is(
  (select count(*)::int from public.list_orphan_menu_images(1)),
  1,
  'respects the limit'
);

select is(
  (select name from public.list_orphan_menu_images(1)),
  (select household_id::text from cleanup_ids) || '/b0000000-0000-0000-0000-0000000000a1/22222222-2222-4222-8222-222222222222.webp',
  'returns the oldest orphan first'
);

select is(
  (select count(*)::int from public.list_orphan_menu_images(500, 48)),
  1,
  'grace period is configurable in hours'
);

-- 参照を外すと（API での置き換え・削除相当）次回の対象になる
update public.menu_recipes set image_path = null where id = 'b0000000-0000-0000-0000-0000000000a1';
select is(
  (select count(*)::int from public.list_orphan_menu_images()),
  3,
  'an object becomes an orphan once its recipe no longer references it'
);

select ok(
  not has_function_privilege('authenticated', 'public.list_orphan_menu_images(integer, integer)', 'execute')
    and not has_function_privilege('anon', 'public.list_orphan_menu_images(integer, integer)', 'execute'),
  'authenticated / anon cannot list orphan images'
);
select ok(
  has_function_privilege('service_role', 'public.list_orphan_menu_images(integer, integer)', 'execute'),
  'service_role can list orphan images'
);

select ok(
  exists (select 1 from cron.job where jobname = 'cleanup-menu-images-daily' and command like '%/functions/v1/cleanup-menu-images%'),
  'daily cleanup cron job is scheduled'
);

select * from finish();
rollback;
