-- AI エージェント献立（献立タブ）: docs/specs/features/agent-menu.md §4.1
--
-- - menu_recipes / menu_recipe_ingredients: エージェントが作る自由記述のレシピ（朝・昼・夜の枠ごと）
-- - agent_api_tokens: エージェントが menu-api Edge Function を呼ぶための個人用 API トークン
--   （平文は保存せず sha256 の hex だけを持つ）
-- - agent_api_rate_limits: menu-api のトークン単位レート制限（service_role 専用）
--
-- 既存の meal_plans / recipes は変更しない。
--
-- private スキーマは Data API（PostgREST）に公開されていないため、service_role 専用の
-- private 関数には Edge Function から呼ぶための薄い public ラッパー（service_role のみ実行可）
-- を用意する（agent_api_resolve_token / agent_api_import_menu_plan）。

-- ===== tables =====

create table public.menu_recipes (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  planned_date date not null,
  meal_slot text not null check (meal_slot in ('breakfast', 'lunch', 'dinner')),
  position integer not null default 0,
  name text not null check (char_length(name) between 1 and 200),
  description text check (description is null or char_length(description) <= 2000),
  servings numeric(6, 2) check (servings is null or servings > 0),
  steps jsonb not null default '[]'::jsonb check (jsonb_typeof(steps) = 'array'),
  source text check (source is null or char_length(source) <= 50),
  cooked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index menu_recipes_household_date_idx
  on public.menu_recipes(household_id, planned_date, meal_slot, position);

create table public.menu_recipe_ingredients (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references public.menu_recipes(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  position integer not null default 0,
  name text not null check (char_length(name) between 1 and 100),
  quantity numeric(12, 2) check (quantity is null or quantity > 0),
  unit text check (unit is null or char_length(unit) <= 20),
  item_id uuid references public.items(id) on delete set null,
  consume_amount numeric(12, 2) check (consume_amount is null or consume_amount > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index menu_recipe_ingredients_recipe_idx
  on public.menu_recipe_ingredients(recipe_id, position);
create index menu_recipe_ingredients_item_idx
  on public.menu_recipe_ingredients(item_id);
create index menu_recipe_ingredients_household_idx
  on public.menu_recipe_ingredients(household_id);

create table public.agent_api_tokens (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 50),
  token_prefix text not null,
  token_hash text not null unique,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create index agent_api_tokens_user_idx on public.agent_api_tokens(user_id, created_at desc);

create table public.agent_api_rate_limits (
  token_id uuid primary key references public.agent_api_tokens(id) on delete cascade,
  window_start timestamptz not null default now(),
  request_count integer not null default 0
);

-- ===== triggers =====

create trigger menu_recipes_set_updated_at
  before update on public.menu_recipes
  for each row execute function public.set_updated_at();

create trigger menu_recipe_ingredients_set_updated_at
  before update on public.menu_recipe_ingredients
  for each row execute function public.set_updated_at();

create trigger menu_recipes_assign_household
  before insert or update of household_id, user_id on public.menu_recipes
  for each row execute function private.assign_current_household_id();

create trigger agent_api_tokens_assign_household
  before insert or update of household_id, user_id on public.agent_api_tokens
  for each row execute function private.assign_current_household_id();

-- 食材の household_id は親レシピから埋める。authenticated からの直接書き込みでは
-- menu_recipes / items の RLS が効くため、他 household のレシピ・アイテムは見えず拒否される。
create or replace function private.assign_menu_ingredient_household_id()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_household_id uuid;
begin
  select r.household_id into v_household_id
  from public.menu_recipes r
  where r.id = new.recipe_id;

  if v_household_id is null then
    raise exception 'recipe does not belong to current household' using errcode = '42501';
  end if;

  if new.household_id is not null and new.household_id <> v_household_id then
    raise exception 'row household does not match recipe household' using errcode = '42501';
  end if;

  if new.item_id is not null and not exists (
    select 1 from public.items i
    where i.id = new.item_id and i.household_id = v_household_id
  ) then
    raise exception 'item does not belong to recipe household' using errcode = '42501';
  end if;

  new.household_id := v_household_id;
  return new;
end;
$$;

revoke all on function private.assign_menu_ingredient_household_id() from public, anon;
grant execute on function private.assign_menu_ingredient_household_id() to authenticated;

create trigger menu_recipe_ingredients_assign_household
  before insert or update of household_id, recipe_id, item_id on public.menu_recipe_ingredients
  for each row execute function private.assign_menu_ingredient_household_id();

-- 失効したトークンを復活させない（漏えいを理由に失効させたトークンを戻せないようにする）。
create or replace function private.guard_agent_api_token_revocation()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at then
    raise exception 'revoked token cannot be restored' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function private.guard_agent_api_token_revocation() from public, anon;
grant execute on function private.guard_agent_api_token_revocation() to authenticated;

create trigger agent_api_tokens_guard_revocation
  before update of revoked_at on public.agent_api_tokens
  for each row execute function private.guard_agent_api_token_revocation();

-- ===== RLS =====

alter table public.menu_recipes enable row level security;
alter table public.menu_recipe_ingredients enable row level security;
alter table public.agent_api_tokens enable row level security;
alter table public.agent_api_rate_limits enable row level security;

create policy menu_recipes_household_all on public.menu_recipes for all to authenticated
  using (household_id = (select private.current_household_id()))
  with check (household_id = (select private.current_household_id()));

create policy menu_recipe_ingredients_household_all on public.menu_recipe_ingredients for all to authenticated
  using (
    household_id = (select private.current_household_id())
    and exists (
      select 1 from public.menu_recipes r
      where r.id = menu_recipe_ingredients.recipe_id
        and r.household_id = menu_recipe_ingredients.household_id
    )
    and (
      item_id is null
      or exists (
        select 1 from public.items i
        where i.id = menu_recipe_ingredients.item_id
          and i.household_id = menu_recipe_ingredients.household_id
      )
    )
  )
  with check (
    household_id = (select private.current_household_id())
    and exists (
      select 1 from public.menu_recipes r
      where r.id = menu_recipe_ingredients.recipe_id
        and r.household_id = menu_recipe_ingredients.household_id
    )
    and (
      item_id is null
      or exists (
        select 1 from public.items i
        where i.id = menu_recipe_ingredients.item_id
          and i.household_id = menu_recipe_ingredients.household_id
      )
    )
  );

-- 自分のトークンだけ見られる・失効できる。insert / delete のポリシーは置かない（RPC 経由のみ）。
create policy agent_api_tokens_owner_select on public.agent_api_tokens for select to authenticated
  using (user_id = (select auth.uid()));

create policy agent_api_tokens_owner_update on public.agent_api_tokens for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- agent_api_rate_limits: ポリシーなし（service_role 専用）

-- MFA AAL（20261010000001 と同じ restrictive ポリシー）
do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'menu_recipes',
    'menu_recipe_ingredients',
    'agent_api_tokens'
  ]
  loop
    execute format('drop policy if exists mfa_aal_required on public.%I', table_name);
    execute format(
      'create policy mfa_aal_required on public.%I as restrictive for all to authenticated using ((select private.mfa_access_allowed())) with check ((select private.mfa_access_allowed()))',
      table_name
    );
  end loop;
end;
$$;

-- ===== grants（20261024000001 / 20261024000002 の方針: 明示 grant + anon には与えない） =====

revoke all on table public.menu_recipes from public, anon;
revoke all on table public.menu_recipe_ingredients from public, anon;
grant all on table public.menu_recipes to authenticated, service_role;
grant all on table public.menu_recipe_ingredients to authenticated, service_role;

-- token_hash は authenticated にも見せない（列単位 grant）。更新できるのは revoked_at だけ。
revoke all on table public.agent_api_tokens from public, anon, authenticated;
grant select (id, household_id, user_id, name, token_prefix, last_used_at, revoked_at, created_at)
  on table public.agent_api_tokens to authenticated;
grant update (revoked_at) on table public.agent_api_tokens to authenticated;
grant all on table public.agent_api_tokens to service_role;

revoke all on table public.agent_api_rate_limits from public, anon, authenticated;
grant all on table public.agent_api_rate_limits to service_role;

-- ===== JSON helpers（import_menu_plan 用） =====

-- p_value が文字列なら返し、null / 欠落なら null、それ以外の型なら 22023。
create or replace function private.menu_json_text(p_value jsonb, p_path text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p_value) <> 'string' then
    raise exception '% must be a string', p_path using errcode = '22023';
  end if;
  return p_value #>> '{}';
end;
$$;

create or replace function private.menu_json_numeric(p_value jsonb, p_path text)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p_value) <> 'number' then
    raise exception '% must be a number', p_path using errcode = '22023';
  end if;
  return (p_value #>> '{}')::numeric;
end;
$$;

revoke all on function private.menu_json_text(jsonb, text) from public, anon, authenticated;
revoke all on function private.menu_json_numeric(jsonb, text) from public, anon, authenticated;

-- ===== RPC: import_menu_plan =====

-- spec §3.1 の形式を 1 トランザクションで登録する。書かれた枠だけ置き換える（既存レシピは
-- 作った済みでも削除）。item_id は p_household の未アーカイブアイテムのときだけ使い、それ以外は自動紐づけに
-- まわす。自動紐づけは未アーカイブ在庫で名前（前後空白除去・大文字小文字無視）が
-- ちょうど 1 件一致したときだけ。consume_amount が無く、食材の unit とアイテムの単位
-- （items.content_unit）が一致する場合は quantity を consume_amount にする。
create or replace function private.import_menu_plan(
  p_household uuid,
  p_user uuid,
  p_payload jsonb,
  p_default_source text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_slots constant text[] := array['breakfast', 'lunch', 'dinner'];
  v_days jsonb;
  v_day jsonb;
  v_day_index integer;
  v_date date;
  v_meals jsonb;
  v_slot text;
  v_recipes jsonb;
  v_recipe jsonb;
  v_recipe_pos integer;
  v_recipe_path text;
  v_recipe_id uuid;
  v_steps jsonb;
  v_ingredients jsonb;
  v_ing jsonb;
  v_ing_pos integer;
  v_ing_path text;
  v_ing_name text;
  v_quantity numeric;
  v_unit text;
  v_item_text text;
  v_item_id uuid;
  v_item_unit text;
  v_consume numeric;
  v_match_count integer;
  v_source text;
  v_day_count integer := 0;
  v_recipe_count integer := 0;
  v_linked integer := 0;
begin
  if p_household is null or p_user is null then
    raise exception 'household and user are required' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.household_members hm
    where hm.household_id = p_household and hm.user_id = p_user
  ) then
    raise exception 'user does not belong to the household' using errcode = '42501';
  end if;

  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'payload must be an object' using errcode = '22023';
  end if;

  v_days := p_payload -> 'days';
  if v_days is null or jsonb_typeof(v_days) <> 'array'
    or jsonb_array_length(v_days) not between 1 and 31 then
    raise exception 'days must be an array of 1-31 entries' using errcode = '22023';
  end if;

  v_source := nullif(btrim(coalesce(private.menu_json_text(p_payload -> 'source', 'source'), p_default_source, '')), '');

  if (
    select count(distinct d ->> 'date') from jsonb_array_elements(v_days) d
  ) <> jsonb_array_length(v_days) then
    raise exception 'days contains duplicate dates' using errcode = '22023';
  end if;

  for v_day, v_day_index in
    select value, ordinality - 1 from jsonb_array_elements(v_days) with ordinality
  loop
    if jsonb_typeof(v_day) <> 'object' then
      raise exception 'days[%] must be an object', v_day_index using errcode = '22023';
    end if;

    if jsonb_typeof(v_day -> 'date') is distinct from 'string'
      or (v_day ->> 'date') !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'days[%].date must be YYYY-MM-DD', v_day_index using errcode = '22023';
    end if;
    begin
      v_date := (v_day ->> 'date')::date;
    exception when invalid_datetime_format or datetime_field_overflow then
      raise exception 'days[%].date is not a valid date', v_day_index using errcode = '22023';
    end;

    v_meals := v_day -> 'meals';
    if v_meals is null or jsonb_typeof(v_meals) <> 'object' then
      raise exception 'days[%].meals must be an object', v_day_index using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_object_keys(v_meals) k where k <> all (c_slots)) then
      raise exception 'days[%].meals has an unknown slot', v_day_index using errcode = '22023';
    end if;

    v_day_count := v_day_count + 1;

    foreach v_slot in array c_slots loop
      continue when not (v_meals ? v_slot);

      v_recipes := v_meals -> v_slot;
      if jsonb_typeof(v_recipes) <> 'array' then
        raise exception 'days[%].meals.% must be an array', v_day_index, v_slot using errcode = '22023';
      end if;

      -- 同じ枠への同時取り込みで、互いの削除をすり抜けて両方の行が残らないよう直列化する
      perform pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(format('menu:%s:%s:%s', p_household, v_date, v_slot), 0)
      );

      delete from public.menu_recipes
      where household_id = p_household and planned_date = v_date and meal_slot = v_slot;

      for v_recipe, v_recipe_pos in
        select value, (ordinality - 1)::integer from jsonb_array_elements(v_recipes) with ordinality
      loop
        v_recipe_path := format('days[%s].meals.%s[%s]', v_day_index, v_slot, v_recipe_pos);
        if jsonb_typeof(v_recipe) <> 'object' then
          raise exception '% must be an object', v_recipe_path using errcode = '22023';
        end if;
        if jsonb_typeof(v_recipe -> 'name') is distinct from 'string' then
          raise exception '%.name is required', v_recipe_path using errcode = '22023';
        end if;

        v_steps := coalesce(nullif(v_recipe -> 'steps', 'null'::jsonb), '[]'::jsonb);
        if jsonb_typeof(v_steps) <> 'array'
          or jsonb_array_length(v_steps) > 30
          or exists (
            select 1 from jsonb_array_elements(v_steps) s
            where jsonb_typeof(s) <> 'string' or char_length(s #>> '{}') > 1000
          ) then
          raise exception '%.steps must be an array of up to 30 strings (each <= 1000 chars)', v_recipe_path
            using errcode = '22023';
        end if;

        v_ingredients := coalesce(nullif(v_recipe -> 'ingredients', 'null'::jsonb), '[]'::jsonb);
        if jsonb_typeof(v_ingredients) <> 'array' or jsonb_array_length(v_ingredients) > 50 then
          raise exception '%.ingredients must be an array of up to 50 entries', v_recipe_path
            using errcode = '22023';
        end if;

        insert into public.menu_recipes (
          household_id, user_id, planned_date, meal_slot, position,
          name, description, servings, steps, source
        )
        values (
          p_household,
          p_user,
          v_date,
          v_slot,
          v_recipe_pos,
          v_recipe ->> 'name',
          private.menu_json_text(v_recipe -> 'description', v_recipe_path || '.description'),
          private.menu_json_numeric(v_recipe -> 'servings', v_recipe_path || '.servings'),
          v_steps,
          v_source
        )
        returning id into v_recipe_id;

        v_recipe_count := v_recipe_count + 1;

        for v_ing, v_ing_pos in
          select value, (ordinality - 1)::integer from jsonb_array_elements(v_ingredients) with ordinality
        loop
          v_ing_path := format('%s.ingredients[%s]', v_recipe_path, v_ing_pos);
          if jsonb_typeof(v_ing) <> 'object' then
            raise exception '% must be an object', v_ing_path using errcode = '22023';
          end if;
          if jsonb_typeof(v_ing -> 'name') is distinct from 'string' then
            raise exception '%.name is required', v_ing_path using errcode = '22023';
          end if;

          v_ing_name := v_ing ->> 'name';
          v_quantity := private.menu_json_numeric(v_ing -> 'quantity', v_ing_path || '.quantity');
          v_unit := private.menu_json_text(v_ing -> 'unit', v_ing_path || '.unit');
          v_consume := private.menu_json_numeric(v_ing -> 'consume_amount', v_ing_path || '.consume_amount');
          v_item_text := private.menu_json_text(v_ing -> 'item_id', v_ing_path || '.item_id');
          v_item_id := null;
          v_item_unit := null;

          -- 明示の item_id: 同じ household の未アーカイブアイテムのときだけ採用
          if v_item_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
            select i.id, i.content_unit into v_item_id, v_item_unit
            from public.items i
            where i.id = v_item_text::uuid
              and i.household_id = p_household
              and i.deleted_at is null;
          end if;

          -- 自動紐づけ: 未アーカイブ在庫で名前がちょうど 1 件一致
          if v_item_id is null then
            select count(*)::integer, (array_agg(i.id))[1], (array_agg(i.content_unit))[1]
            into v_match_count, v_item_id, v_item_unit
            from public.items i
            where i.household_id = p_household
              and i.deleted_at is null
              and lower(btrim(i.name)) = lower(btrim(v_ing_name));

            if v_match_count <> 1 then
              v_item_id := null;
              v_item_unit := null;
            end if;
          end if;

          if v_item_id is null then
            v_consume := null;
          else
            v_linked := v_linked + 1;
            if v_consume is null
              and v_quantity is not null
              and v_unit is not null
              and lower(btrim(v_unit)) = lower(btrim(v_item_unit)) then
              v_consume := v_quantity;
            end if;
          end if;

          insert into public.menu_recipe_ingredients (
            recipe_id, household_id, position, name, quantity, unit, item_id, consume_amount
          )
          values (
            v_recipe_id, p_household, v_ing_pos, v_ing_name, v_quantity, v_unit, v_item_id, v_consume
          );
        end loop;
      end loop;
    end loop;
  end loop;

  return jsonb_build_object('days', v_day_count, 'recipes', v_recipe_count, 'linked', v_linked);
end;
$$;

revoke all on function private.import_menu_plan(uuid, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function private.import_menu_plan(uuid, uuid, jsonb, text) to service_role;

-- 取り込み画面（JSON 貼り付け）用。呼び出しユーザーの household に登録する。
create or replace function public.import_menu_plan(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_household_id uuid;
begin
  if not (select private.mfa_access_allowed()) then
    raise exception 'mfa verification required' using errcode = '42501';
  end if;

  v_household_id := private.current_household_id();
  if v_user_id is null or v_household_id is null then
    raise exception 'user does not belong to a household' using errcode = '42501';
  end if;

  return private.import_menu_plan(v_household_id, v_user_id, p_payload, null);
end;
$$;

revoke all on function public.import_menu_plan(jsonb) from public, anon;
grant execute on function public.import_menu_plan(jsonb) to authenticated;

-- ===== RPC: agent API tokens =====

create or replace function public.create_agent_api_token(p_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_household_id uuid;
  v_name text := btrim(coalesce(p_name, ''));
  v_token text;
  v_prefix text;
  v_id uuid;
begin
  if not (select private.mfa_access_allowed()) then
    raise exception 'mfa verification required' using errcode = '42501';
  end if;

  v_household_id := private.current_household_id();
  if v_user_id is null or v_household_id is null then
    raise exception 'user does not belong to a household' using errcode = '42501';
  end if;

  if char_length(v_name) not between 1 and 50 then
    raise exception 'token name must be 1-50 characters' using errcode = '22023';
  end if;

  -- hkp_ + base64url(32 バイト乱数)（パディングなし）
  v_token := 'hkp_' || translate(encode(extensions.gen_random_bytes(32), 'base64'), E'+/=\n', '-_');
  v_prefix := left(v_token, 8);

  insert into public.agent_api_tokens (household_id, user_id, name, token_prefix, token_hash)
  values (
    v_household_id,
    v_user_id,
    v_name,
    v_prefix,
    encode(pg_catalog.sha256(convert_to(v_token, 'UTF8')), 'hex')
  )
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'token', v_token, 'token_prefix', v_prefix);
end;
$$;

revoke all on function public.create_agent_api_token(text) from public, anon;
grant execute on function public.create_agent_api_token(text) to authenticated;

-- 失効していないトークンを引き、last_used_at を更新する。作成者がその household の
-- メンバーでなくなったトークン（脱退・除外）は無効として扱う。
create or replace function private.resolve_agent_api_token(p_token_hash text)
returns table (token_id uuid, user_id uuid, household_id uuid, name text)
language sql
security definer
set search_path = ''
as $$
  update public.agent_api_tokens t
  set last_used_at = now()
  from public.household_members hm
  where t.token_hash = p_token_hash
    and t.revoked_at is null
    and hm.user_id = t.user_id
    and hm.household_id = t.household_id
  returning t.id, t.user_id, t.household_id, t.name;
$$;

revoke all on function private.resolve_agent_api_token(text) from public, anon, authenticated;
grant execute on function private.resolve_agent_api_token(text) to service_role;

-- ===== service_role 用 public ラッパー（private は Data API に公開されていないため） =====

create or replace function public.agent_api_resolve_token(p_token_hash text)
returns table (token_id uuid, user_id uuid, household_id uuid, name text)
language sql
security definer
set search_path = ''
as $$
  select * from private.resolve_agent_api_token(p_token_hash);
$$;

revoke all on function public.agent_api_resolve_token(text) from public, anon, authenticated;
grant execute on function public.agent_api_resolve_token(text) to service_role;

create or replace function public.agent_api_import_menu_plan(
  p_household uuid,
  p_user uuid,
  p_payload jsonb,
  p_default_source text
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select private.import_menu_plan(p_household, p_user, p_payload, p_default_source);
$$;

revoke all on function public.agent_api_import_menu_plan(uuid, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.agent_api_import_menu_plan(uuid, uuid, jsonb, text) to service_role;

-- menu-api のトークン単位レート制限（固定ウィンドウ: 60 秒あたり 60 リクエスト）。
-- check_recipe_rate_limit と同じ形。トークン ID は Edge Function が resolve 済みの値を渡す。
create or replace function public.agent_api_check_rate_limit(p_token_id uuid)
returns table (allowed boolean, retry_after_seconds integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_max_requests constant integer := 60;
  v_window_seconds constant integer := 60;
  v_row public.agent_api_rate_limits%rowtype;
  v_now timestamptz := now();
begin
  if p_token_id is null then
    return query select false, v_window_seconds;
    return;
  end if;

  insert into public.agent_api_rate_limits (token_id, window_start, request_count)
  values (p_token_id, v_now, 0)
  on conflict (token_id) do nothing;

  select * into v_row
  from public.agent_api_rate_limits
  where token_id = p_token_id
  for update;

  if v_now - v_row.window_start > pg_catalog.make_interval(secs => v_window_seconds) then
    update public.agent_api_rate_limits
    set window_start = v_now, request_count = 1
    where token_id = p_token_id;
    return query select true, 0;
    return;
  end if;

  if v_row.request_count + 1 > v_max_requests then
    return query select
      false,
      greatest(
        1,
        ceil(extract(epoch from (
          v_row.window_start + pg_catalog.make_interval(secs => v_window_seconds) - v_now
        )))
      )::integer;
    return;
  end if;

  update public.agent_api_rate_limits
  set request_count = request_count + 1
  where token_id = p_token_id;
  return query select true, 0;
end;
$$;

revoke all on function public.agent_api_check_rate_limit(uuid) from public, anon, authenticated;
grant execute on function public.agent_api_check_rate_limit(uuid) to service_role;
