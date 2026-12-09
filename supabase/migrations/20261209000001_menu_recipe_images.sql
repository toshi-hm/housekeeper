-- 献立レシピ 1 品ごとの画像: docs/specs/features/agent-menu.md §4.6
--
-- - menu_recipes.image_path: Storage バケット `menu-images` のオブジェクトキー
--   `<household_id>/<recipe_id>/<uuid>.<ext>`。差し替えのたびに新しいキーへ書き（上書きしない）、
--   DB 更新が成功してから旧オブジェクトを消す。check 制約で自分の行の household / id に一致する
--   パスしか入れられないようにし、別 household のオブジェクトを参照させない。
-- - バケット `menu-images`（private、5MB、jpeg/png/webp）と storage.objects のポリシー。
--   item-images / location-photos と同じく、先頭フォルダが現在の household のものだけ読み書きできる。

alter table public.menu_recipes
  add column image_path text;

alter table public.menu_recipes
  add constraint menu_recipes_image_path_format check (
    image_path is null
    or image_path ~ (
      '^' || household_id::text || '/' || id::text
      || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp)$'
    )
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('menu-images', 'menu-images', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists menu_images_household_select on storage.objects;
drop policy if exists menu_images_household_insert on storage.objects;
drop policy if exists menu_images_household_update on storage.objects;
drop policy if exists menu_images_household_delete on storage.objects;

create policy menu_images_household_select
  on storage.objects for select to authenticated
  using (
    bucket_id = 'menu-images'
    and (storage.foldername(name))[1] = (select private.current_household_id())::text
  );

create policy menu_images_household_insert
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'menu-images'
    and (storage.foldername(name))[1] = (select private.current_household_id())::text
  );

create policy menu_images_household_update
  on storage.objects for update to authenticated
  using (
    bucket_id = 'menu-images'
    and (storage.foldername(name))[1] = (select private.current_household_id())::text
  )
  with check (
    bucket_id = 'menu-images'
    and (storage.foldername(name))[1] = (select private.current_household_id())::text
  );

create policy menu_images_household_delete
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'menu-images'
    and (storage.foldername(name))[1] = (select private.current_household_id())::text
  );

-- aal2 要求（20261010000001_extend_mfa_aal_policies.sql）を menu-images にも広げる
drop policy if exists mfa_aal_required on storage.objects;
create policy mfa_aal_required
  on storage.objects
  as restrictive
  for all
  to authenticated
  using (
    bucket_id not in ('item-images', 'location-photos', 'menu-images')
    or (select private.mfa_access_allowed())
  )
  with check (
    bucket_id not in ('item-images', 'location-photos', 'menu-images')
    or (select private.mfa_access_allowed())
  );
