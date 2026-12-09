-- 献立レシピの画像（docs/specs/features/agent-menu.md §4.6）。
-- menu_recipes.image_path の形式制約と、menu-images バケットの household 分離・MFA ガード。
begin;

select plan(14);

insert into auth.users (id, email) values
  ('af000000-0000-0000-0000-00000000000a', 'menu-image-a@example.com'),
  ('af000000-0000-0000-0000-00000000000b', 'menu-image-b@example.com'),
  ('af000000-0000-0000-0000-00000000000c', 'menu-image-mfa@example.com');

create temp table menu_image_ids (key text primary key, household_id uuid);
insert into menu_image_ids
select 'a', household_id from public.household_members where user_id = 'af000000-0000-0000-0000-00000000000a'
union all
select 'b', household_id from public.household_members where user_id = 'af000000-0000-0000-0000-00000000000b'
union all
select 'c', household_id from public.household_members where user_id = 'af000000-0000-0000-0000-00000000000c';
grant select on menu_image_ids to authenticated;

insert into public.menu_recipes (id, user_id, planned_date, meal_slot, name) values
  ('af000000-0000-0000-0000-0000000000a1', 'af000000-0000-0000-0000-00000000000a', '2026-12-09', 'dinner', '鮭の塩焼き'),
  ('af000000-0000-0000-0000-0000000000b1', 'af000000-0000-0000-0000-00000000000b', '2026-12-09', 'dinner', 'カレー');

insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at)
values ('af000000-0000-0000-0000-0000000000f1', 'af000000-0000-0000-0000-00000000000c', 'totp', 'verified', now(), now());

-- ===== バケット =====

select ok(
  exists (
    select 1 from storage.buckets
    where id = 'menu-images' and public = false and file_size_limit = 5242880
      and allowed_mime_types @> array['image/jpeg', 'image/png', 'image/webp']
  ),
  'menu-images bucket is private with a 5MB jpeg/png/webp limit'
);

insert into storage.objects (bucket_id, name, owner_id) values
  ('menu-images', (select household_id::text from menu_image_ids where key = 'b') || '/af000000-0000-0000-0000-0000000000b1.webp', 'af000000-0000-0000-0000-00000000000b');

-- ===== household A のメンバーとして =====

select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'af000000-0000-0000-0000-00000000000a', 'role', 'authenticated')::text,
  true
);
set local role authenticated;

select lives_ok(
  $$update public.menu_recipes
    set image_path = (select household_id::text from menu_image_ids where key = 'a') || '/af000000-0000-0000-0000-0000000000a1/0b6f5a5e-1111-4222-8333-944455556666.webp'
    where id = 'af000000-0000-0000-0000-0000000000a1'$$,
  'image_path can point at <household>/<recipe id>/<uuid>.<ext>'
);
select throws_ok(
  $$update public.menu_recipes
    set image_path = (select household_id::text from menu_image_ids where key = 'b') || '/af000000-0000-0000-0000-0000000000a1/0b6f5a5e-1111-4222-8333-944455556666.webp'
    where id = 'af000000-0000-0000-0000-0000000000a1'$$,
  '23514', null,
  'image_path cannot point at another household prefix'
);
select throws_ok(
  $$update public.menu_recipes
    set image_path = (select household_id::text from menu_image_ids where key = 'a') || '/af000000-0000-0000-0000-0000000000b1/0b6f5a5e-1111-4222-8333-944455556666.webp'
    where id = 'af000000-0000-0000-0000-0000000000a1'$$,
  '23514', null,
  'image_path cannot point at another recipe id'
);
select throws_ok(
  $$update public.menu_recipes
    set image_path = (select household_id::text from menu_image_ids where key = 'a') || '/af000000-0000-0000-0000-0000000000a1/0b6f5a5e-1111-4222-8333-944455556666.gif'
    where id = 'af000000-0000-0000-0000-0000000000a1'$$,
  '23514', null,
  'image_path only allows jpg/jpeg/png/webp'
);
select throws_ok(
  $$update public.menu_recipes
    set image_path = (select household_id::text from menu_image_ids where key = 'a') || '/af000000-0000-0000-0000-0000000000a1/not-a-uuid.webp'
    where id = 'af000000-0000-0000-0000-0000000000a1'$$,
  '23514', null,
  'image_path file name must be a uuid'
);
select lives_ok(
  $$update public.menu_recipes set image_path = null where id = 'af000000-0000-0000-0000-0000000000a1'$$,
  'image_path can be cleared'
);

select lives_ok(
  $$insert into storage.objects (bucket_id, name, owner_id)
    values ('menu-images', (select household_id::text from menu_image_ids where key = 'a') || '/af000000-0000-0000-0000-0000000000a1.webp', auth.uid()::text)$$,
  'member can upload under the current household prefix'
);
select throws_ok(
  $$insert into storage.objects (bucket_id, name, owner_id)
    values ('menu-images', (select household_id::text from menu_image_ids where key = 'b') || '/forged.webp', auth.uid()::text)$$,
  '42501', null,
  'member cannot upload under another household prefix'
);
select throws_ok(
  $$insert into storage.objects (bucket_id, name, owner_id)
    values ('menu-images', auth.uid()::text || '/forged.webp', auth.uid()::text)$$,
  '42501', null,
  'member cannot upload under a user prefix'
);
select is(
  (select count(*)::int from storage.objects where bucket_id = 'menu-images'),
  1,
  'member only sees menu images of the current household'
);
select is(
  (select count(*)::int from storage.objects
   where bucket_id = 'menu-images'
     and name like (select household_id::text from menu_image_ids where key = 'b') || '/%'),
  0,
  'member cannot read another household menu image'
);

-- ===== MFA 登録済みユーザーの aal1 セッション =====

reset role;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'af000000-0000-0000-0000-00000000000c', 'role', 'authenticated', 'aal', 'aal1')::text,
  true
);
set local role authenticated;

select throws_ok(
  $$insert into storage.objects (bucket_id, name, owner_id)
    values ('menu-images', (select household_id::text from menu_image_ids where key = 'c') || '/aal1.webp', auth.uid()::text)$$,
  '42501', null,
  'aal1 session of an MFA user cannot upload menu images'
);

reset role;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'af000000-0000-0000-0000-00000000000c', 'role', 'authenticated', 'aal', 'aal2')::text,
  true
);
set local role authenticated;

select lives_ok(
  $$insert into storage.objects (bucket_id, name, owner_id)
    values ('menu-images', (select household_id::text from menu_image_ids where key = 'c') || '/aal2.webp', auth.uid()::text)$$,
  'aal2 session of an MFA user can upload menu images'
);

select * from finish();
rollback;
