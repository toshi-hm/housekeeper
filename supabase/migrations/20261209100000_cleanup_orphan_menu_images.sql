-- 献立レシピ画像の孤立オブジェクト掃除: docs/specs/features/agent-menu.md §4.6
--
-- menu-images バケットのオブジェクトのうち、どの menu_recipes.image_path からも参照されて
-- おらず、作成から猶予時間（既定 24 時間）を過ぎたものを Edge Function `cleanup-menu-images`
-- が毎日削除する。API / 取り込みによる枠の置き換え・DELETE /menu-api/menus・アップロード後の
-- DB 更新失敗など、原因を問わず参照が外れたオブジェクトを回収する。猶予時間はアップロード直後で
-- まだ image_path を更新していないオブジェクトを消さないため。
--
-- storage スキーマは Data API に公開されていないため、service_role だけが呼べる public 関数で
-- 候補を返し、実際の削除は Edge Function から Storage API で行う（SQL で storage.objects を
-- 直接消すと実体が残る）。

create index if not exists menu_recipes_image_path_idx
  on public.menu_recipes(image_path)
  where image_path is not null;

create or replace function public.list_orphan_menu_images(
  p_limit integer default 500,
  p_grace_hours integer default 24
)
returns table(name text)
language sql
stable
security definer
set search_path = ''
as $$
  select o.name
  from storage.objects o
  where o.bucket_id = 'menu-images'
    and o.created_at < now() - make_interval(hours => greatest(coalesce(p_grace_hours, 24), 1))
    and not exists (
      select 1 from public.menu_recipes r where r.image_path = o.name
    )
  order by o.created_at, o.name
  limit least(greatest(coalesce(p_limit, 500), 1), 1000);
$$;

revoke all on function public.list_orphan_menu_images(integer, integer) from public, anon, authenticated;
grant execute on function public.list_orphan_menu_images(integer, integer) to service_role;

-- 毎日 1 回（UTC 18:23 = JST 3:23）。Vault secrets は既存の通知ジョブと共用する
-- （project_url, service_role_key, cron_secret）。
select cron.unschedule('cleanup-menu-images-daily')
where exists (select 1 from cron.job where jobname = 'cleanup-menu-images-daily');

select cron.schedule(
  'cleanup-menu-images-daily',
  '23 18 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
           || '/functions/v1/cleanup-menu-images',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key'),
      'X-Cron-Secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);
