-- AI エージェント献立（docs/specs/features/agent-menu.md §4.1 / §4.4）。
-- RLS の household 分離、import_menu_plan の置き換え・自動紐づけ・他 household の item_id 無視、
-- API トークンの発行・照合・失効、権限、MFA ガード、レート制限。
begin;

select plan(57);

-- ===== setup（superuser、JWT なし: トリガーは user_id から household を引く） =====

insert into auth.users (id, email) values
  ('ae000000-0000-0000-0000-00000000000a', 'menu-a@example.com'),
  ('ae000000-0000-0000-0000-00000000000b', 'menu-b@example.com'),
  ('ae000000-0000-0000-0000-00000000000c', 'menu-mfa@example.com');

insert into public.items (id, user_id, name, units, content_amount, content_unit, deleted_at) values
  ('ae000000-0000-0000-0000-0000000000a1', 'ae000000-0000-0000-0000-00000000000a', '鮭', 2, 1, '切れ', null),
  ('ae000000-0000-0000-0000-0000000000a2', 'ae000000-0000-0000-0000-00000000000a', '卵', 6, 1, '個', null),
  ('ae000000-0000-0000-0000-0000000000a3', 'ae000000-0000-0000-0000-00000000000a', '卵', 4, 1, '個', null),
  ('ae000000-0000-0000-0000-0000000000a4', 'ae000000-0000-0000-0000-00000000000a', '牛乳', 1, 1000, 'mL', now()),
  ('ae000000-0000-0000-0000-0000000000a5', 'ae000000-0000-0000-0000-00000000000a', ' Tofu ', 1, 1, '丁', null),
  ('ae000000-0000-0000-0000-0000000000b1', 'ae000000-0000-0000-0000-00000000000b', '鮭', 3, 1, '切れ', null);

create temp table menu_test_ids (key text primary key, household_id uuid);
insert into menu_test_ids
select 'a', household_id from public.household_members where user_id = 'ae000000-0000-0000-0000-00000000000a'
union all
select 'b', household_id from public.household_members where user_id = 'ae000000-0000-0000-0000-00000000000b';

create temp table menu_test_tokens (token text);
grant all on menu_test_tokens to authenticated;

-- ===== import: 登録・自動紐づけ =====

select is(
  private.import_menu_plan(
    (select household_id from menu_test_ids where key = 'a'),
    'ae000000-0000-0000-0000-00000000000a',
    $json${
      "days": [{
        "date": "2026-12-09",
        "meals": {
          "lunch": [{ "name": "親子丼" }, { "name": "味噌汁" }],
          "dinner": [{
            "name": "鮭の塩焼き",
            "servings": 2,
            "steps": ["塩をふる", "焼く"],
            "ingredients": [
              { "name": "鮭", "quantity": 2, "unit": "切れ" },
              { "name": "卵", "quantity": 1, "unit": "個" },
              { "name": "牛乳", "quantity": 100, "unit": "mL" },
              { "name": "TOFU", "quantity": 1, "unit": "個" },
              { "name": "鮭", "item_id": "ae000000-0000-0000-0000-0000000000b1", "consume_amount": 3 },
              { "name": "なんでも", "item_id": "ae000000-0000-0000-0000-0000000000a2", "quantity": 1, "unit": "個" },
              { "name": "塩", "item_id": "not-a-uuid" },
              { "name": "ミルク", "item_id": "ae000000-0000-0000-0000-0000000000a4", "consume_amount": 1 }
            ]
          }]
        }
      }]
    }$json$::jsonb,
    'Muse'
  ),
  '{"days": 1, "recipes": 3, "linked": 4}'::jsonb,
  'import returns day / recipe / linked counts'
);

select is(
  (select array_agg(name order by meal_slot, position) from public.menu_recipes
   where household_id = (select household_id from menu_test_ids where key = 'a')),
  array['鮭の塩焼き', '親子丼', '味噌汁'],
  'recipes are stored per slot in payload order'
);

select is(
  (select count(*)::int from public.menu_recipes where source = 'Muse' and user_id = 'ae000000-0000-0000-0000-00000000000a'),
  3,
  'default source (token name) and creator are recorded'
);

select is(
  (select steps from public.menu_recipes where name = '鮭の塩焼き'),
  '["塩をふる", "焼く"]'::jsonb,
  'steps are stored as a json array'
);

select is(
  (select household_id from public.menu_recipe_ingredients where name = '鮭' and position = 0),
  (select household_id from menu_test_ids where key = 'a'),
  'ingredient household is taken from the parent recipe'
);

select results_eq(
  $$select item_id, consume_amount from public.menu_recipe_ingredients
    where recipe_id = (select id from public.menu_recipes where name = '鮭の塩焼き') and position = 0$$,
  $$values ('ae000000-0000-0000-0000-0000000000a1'::uuid, 2.00::numeric(12,2))$$,
  'exactly-one name match auto-links and unit-equal quantity becomes consume_amount'
);

select is(
  (select item_id from public.menu_recipe_ingredients where name = '卵'),
  null,
  'ambiguous name (two matches) is not auto-linked'
);

select is(
  (select item_id from public.menu_recipe_ingredients where name = '牛乳'),
  null,
  'archived items are not auto-linked'
);

select results_eq(
  $$select item_id, consume_amount from public.menu_recipe_ingredients where name = 'TOFU'$$,
  $$values ('ae000000-0000-0000-0000-0000000000a5'::uuid, null::numeric(12,2))$$,
  'name match ignores case and surrounding spaces; unit mismatch leaves consume_amount empty'
);

select results_eq(
  $$select item_id, consume_amount from public.menu_recipe_ingredients where position = 4
    and recipe_id = (select id from public.menu_recipes where name = '鮭の塩焼き')$$,
  $$values ('ae000000-0000-0000-0000-0000000000a1'::uuid, 3.00::numeric(12,2))$$,
  'foreign-household item_id is ignored and falls back to auto-linking'
);

select results_eq(
  $$select item_id, consume_amount from public.menu_recipe_ingredients where name = 'なんでも'$$,
  $$values ('ae000000-0000-0000-0000-0000000000a2'::uuid, 1.00::numeric(12,2))$$,
  'explicit same-household item_id is used even when the name differs'
);

select results_eq(
  $$select item_id, consume_amount from public.menu_recipe_ingredients where name = '塩'$$,
  $$values (null::uuid, null::numeric(12,2))$$,
  'malformed item_id is ignored'
);

select results_eq(
  $$select item_id, consume_amount from public.menu_recipe_ingredients where name = 'ミルク'$$,
  $$values (null::uuid, null::numeric(12,2))$$,
  'explicit item_id of an archived item is ignored'
);

-- ===== import: 枠単位の置き換え =====

update public.menu_recipes set cooked_at = now() where name = '鮭の塩焼き';

select is(
  private.import_menu_plan(
    (select household_id from menu_test_ids where key = 'a'),
    'ae000000-0000-0000-0000-00000000000a',
    '{"days": [{"date": "2026-12-09", "meals": {"breakfast": [], "dinner": [{"name": "カレー"}]}}], "source": "dots"}'::jsonb,
    'Muse'
  ),
  '{"days": 1, "recipes": 1, "linked": 0}'::jsonb,
  're-import returns counts for the replaced slots only'
);

select is(
  (select array_agg(name order by position) from public.menu_recipes where meal_slot = 'dinner' and planned_date = '2026-12-09'),
  array['カレー'],
  'written slot is replaced, including cooked recipes'
);

select is(
  (select count(*)::int from public.menu_recipes where meal_slot = 'lunch' and planned_date = '2026-12-09'),
  2,
  'slots not written are kept'
);

select is(
  (select count(*)::int from public.menu_recipe_ingredients where name = 'TOFU'),
  0,
  'ingredients of replaced recipes are deleted'
);

select is(
  (select source from public.menu_recipes where name = 'カレー'),
  'dots',
  'payload source overrides the default source'
);

-- ===== import: SQL 側の検証 =====

select throws_ok(
  $$select private.import_menu_plan(
    (select household_id from menu_test_ids where key = 'a'), 'ae000000-0000-0000-0000-00000000000a',
    '{"days": [{"date": "2026-12-10", "meals": {}}, {"date": "2026-12-10", "meals": {}}]}'::jsonb, null)$$,
  '22023', 'days contains duplicate dates', 'duplicate dates are rejected'
);

select throws_ok(
  $$select private.import_menu_plan(
    (select household_id from menu_test_ids where key = 'a'), 'ae000000-0000-0000-0000-00000000000a',
    '{"days": [{"date": "2026-12-10", "meals": {"snack": []}}]}'::jsonb, null)$$,
  '22023', 'days[0].meals has an unknown slot', 'unknown slots are rejected'
);

select throws_ok(
  $$select private.import_menu_plan(
    (select household_id from menu_test_ids where key = 'a'), 'ae000000-0000-0000-0000-00000000000a',
    '{"days": []}'::jsonb, null)$$,
  '22023', 'days must be an array of 1-31 entries', 'empty days is rejected'
);

select throws_ok(
  $$select private.import_menu_plan(
    (select household_id from menu_test_ids where key = 'a'), 'ae000000-0000-0000-0000-00000000000a',
    '{"days": [{"date": "2026-02-30", "meals": {}}]}'::jsonb, null)$$,
  '22023', 'days[0].date is not a valid date', 'impossible dates are rejected'
);

select throws_ok(
  $$select private.import_menu_plan(
    (select household_id from menu_test_ids where key = 'b'), 'ae000000-0000-0000-0000-00000000000a',
    '{"days": [{"date": "2026-12-10", "meals": {}}]}'::jsonb, null)$$,
  '42501', 'user does not belong to the household', 'user must belong to the target household'
);

select is(
  (select count(*)::int from public.menu_recipes where planned_date = '2026-12-10'),
  0,
  'failed imports leave no rows'
);

-- ===== 権限 =====

select ok(
  not has_function_privilege('authenticated', 'private.import_menu_plan(uuid, uuid, jsonb, text)', 'execute')
    and not has_function_privilege('anon', 'private.import_menu_plan(uuid, uuid, jsonb, text)', 'execute')
    and has_function_privilege('service_role', 'private.import_menu_plan(uuid, uuid, jsonb, text)', 'execute'),
  'private.import_menu_plan is service_role only'
);

select ok(
  not has_function_privilege('authenticated', 'private.resolve_agent_api_token(text)', 'execute')
    and has_function_privilege('service_role', 'private.resolve_agent_api_token(text)', 'execute'),
  'private.resolve_agent_api_token is service_role only'
);

select ok(
  not has_function_privilege('authenticated', 'public.agent_api_import_menu_plan(uuid, uuid, jsonb, text)', 'execute')
    and not has_function_privilege('anon', 'public.agent_api_import_menu_plan(uuid, uuid, jsonb, text)', 'execute')
    and not has_function_privilege('authenticated', 'public.agent_api_resolve_token(text)', 'execute')
    and not has_function_privilege('anon', 'public.agent_api_resolve_token(text)', 'execute')
    and not has_function_privilege('authenticated', 'public.agent_api_check_rate_limit(uuid)', 'execute')
    and has_function_privilege('service_role', 'public.agent_api_import_menu_plan(uuid, uuid, jsonb, text)', 'execute')
    and has_function_privilege('service_role', 'public.agent_api_resolve_token(text)', 'execute')
    and has_function_privilege('service_role', 'public.agent_api_check_rate_limit(uuid)', 'execute'),
  'service wrappers are service_role only'
);

select ok(
  not has_function_privilege('anon', 'public.import_menu_plan(jsonb)', 'execute')
    and not has_function_privilege('anon', 'public.create_agent_api_token(text)', 'execute')
    and has_function_privilege('authenticated', 'public.import_menu_plan(jsonb)', 'execute')
    and has_function_privilege('authenticated', 'public.create_agent_api_token(text)', 'execute'),
  'client RPCs are authenticated only'
);

select ok(
  not has_table_privilege('anon', 'public.menu_recipes', 'select')
    and not has_table_privilege('anon', 'public.menu_recipe_ingredients', 'select')
    and not has_table_privilege('anon', 'public.agent_api_tokens', 'select')
    and not has_table_privilege('authenticated', 'public.agent_api_rate_limits', 'select'),
  'anon has no table privileges; rate limits are service_role only'
);

select ok(
  not has_column_privilege('authenticated', 'public.agent_api_tokens', 'token_hash', 'select')
    and has_column_privilege('authenticated', 'public.agent_api_tokens', 'token_prefix', 'select')
    and not has_table_privilege('authenticated', 'public.agent_api_tokens', 'insert')
    and not has_table_privilege('authenticated', 'public.agent_api_tokens', 'delete'),
  'token_hash is hidden and tokens are created only through the RPC'
);

-- ===== RLS: household 分離 =====

create temp table menu_test_recipe as
select id from public.menu_recipes where name = 'カレー';
grant select on menu_test_recipe to authenticated;

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', 'ae000000-0000-0000-0000-00000000000b', 'role', 'authenticated')::text, true);

select is((select count(*)::int from public.menu_recipes), 0, 'other household cannot see recipes');
select is((select count(*)::int from public.menu_recipe_ingredients), 0, 'other household cannot see ingredients');

with upd as (
  update public.menu_recipes set name = 'hacked' where name = 'カレー' returning 1
)
select is((select count(*)::int from upd), 0, 'other household cannot update recipes');

with del as (
  delete from public.menu_recipes where name = '親子丼' returning 1
)
select is((select count(*)::int from del), 0, 'other household cannot delete recipes');

select throws_ok(
  $$insert into public.menu_recipe_ingredients (recipe_id, name)
    values ((select id from menu_test_recipe), 'x')$$,
  '42501', 'recipe does not belong to current household', 'cannot add ingredients to another household''s recipe'
);

select is(
  public.import_menu_plan('{"days": [{"date": "2026-12-09", "meals": {"dinner": [{"name": "B dinner", "ingredients": [{"name": "鮭", "quantity": 1, "unit": "切れ"}]}]}}]}'::jsonb),
  '{"days": 1, "recipes": 1, "linked": 1}'::jsonb,
  'public.import_menu_plan imports into the caller''s household'
);

select results_eq(
  $$select r.name, i.item_id from public.menu_recipes r join public.menu_recipe_ingredients i on i.recipe_id = r.id$$,
  $$values ('B dinner'::text, 'ae000000-0000-0000-0000-0000000000b1'::uuid)$$,
  'caller sees only own household rows; auto-link stays within the household'
);

select set_config('request.jwt.claims', json_build_object('sub', 'ae000000-0000-0000-0000-00000000000a', 'role', 'authenticated')::text, true);

select is((select count(*)::int from public.menu_recipes), 3, 'household A still sees its own 3 recipes (B import did not replace them)');

select throws_ok(
  $$insert into public.menu_recipe_ingredients (recipe_id, name, item_id)
    values ((select id from public.menu_recipes where name = 'カレー'), 'x', 'ae000000-0000-0000-0000-0000000000b1')$$,
  '42501', 'item does not belong to recipe household', 'cannot link an item from another household'
);

insert into public.menu_recipe_ingredients (recipe_id, name)
values ((select id from public.menu_recipes where name = 'カレー'), 'じゃがいも');

with upd as (
  update public.menu_recipe_ingredients
  set item_id = 'ae000000-0000-0000-0000-0000000000a1', consume_amount = 1, quantity = 2
  where name = 'じゃがいも'
  returning 1
)
select is((select count(*)::int from upd), 1, 'member can link and edit ingredients in own household');

-- ===== API トークン =====

insert into menu_test_tokens select public.create_agent_api_token('  Muse  ') ->> 'token';

select ok(
  (select token ~ '^hkp_[A-Za-z0-9_-]{43}$' from menu_test_tokens),
  'token is hkp_ + base64url(32 bytes)'
);

select results_eq(
  $$select name, token_prefix, revoked_at from public.agent_api_tokens$$,
  $$select 'Muse'::text, left(token, 8), null::timestamptz from menu_test_tokens$$,
  'owner sees the token with trimmed name and display prefix'
);

select throws_ok(
  $$select token_hash from public.agent_api_tokens$$,
  '42501', null, 'token_hash is not readable by clients'
);

select throws_ok(
  $$select public.create_agent_api_token('   ')$$,
  '22023', 'token name must be 1-50 characters', 'empty token names are rejected'
);

select set_config('request.jwt.claims', json_build_object('sub', 'ae000000-0000-0000-0000-00000000000b', 'role', 'authenticated')::text, true);

select is((select count(*)::int from public.agent_api_tokens), 0, 'other users cannot see the token');

with upd as (
  update public.agent_api_tokens set revoked_at = now() returning 1
)
select is((select count(*)::int from upd), 0, 'other users cannot revoke the token');

reset role;

select results_eq(
  $$select user_id, household_id, name
    from private.resolve_agent_api_token((select encode(sha256(convert_to(token, 'UTF8')), 'hex') from menu_test_tokens))$$,
  $$select 'ae000000-0000-0000-0000-00000000000a'::uuid, household_id, 'Muse'::text from menu_test_ids where key = 'a'$$,
  'resolve finds the token by sha256 hash'
);

select isnt((select last_used_at from public.agent_api_tokens where name = 'Muse'), null, 'resolve updates last_used_at');

select is(
  (select count(*)::int from private.resolve_agent_api_token(encode(sha256(convert_to('hkp_wrong', 'UTF8')), 'hex'))),
  0,
  'unknown token does not resolve'
);

-- The function argument must reference g: a FunctionScan whose arguments do not change
-- reuses its cached result on rescan, so the function would run only once.
select is(
  (select count(*)::int from generate_series(1, 60) g
   cross join lateral public.agent_api_check_rate_limit(
     (select t.id from public.agent_api_tokens t where t.name = 'Muse' and g.g > 0)
   ) r
   where r.allowed),
  60,
  '60 requests per minute are allowed'
);

select is(
  (select request_count from public.agent_api_rate_limits
   where token_id = (select id from public.agent_api_tokens where name = 'Muse')),
  60,
  'each of the 60 requests was counted'
);

select is(
  (select allowed from public.agent_api_check_rate_limit((select id from public.agent_api_tokens where name = 'Muse'))),
  false,
  'the 61st request in the window is rate limited'
);

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', 'ae000000-0000-0000-0000-00000000000a', 'role', 'authenticated')::text, true);

with upd as (
  update public.agent_api_tokens set revoked_at = now() where revoked_at is null returning 1
)
select is((select count(*)::int from upd), 1, 'owner can revoke the token');

select throws_ok(
  $$update public.agent_api_tokens set revoked_at = null$$,
  '42501', 'revoked token cannot be restored', 'revoked tokens cannot be restored'
);

reset role;

select is(
  (select count(*)::int from private.resolve_agent_api_token((select encode(sha256(convert_to(token, 'UTF8')), 'hex') from menu_test_tokens))),
  0,
  'revoked token does not resolve'
);

-- ===== MFA ガード（security definer RPC） =====

insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at)
values ('ae000000-0000-0000-0000-0000000000f1', 'ae000000-0000-0000-0000-00000000000c', 'totp', 'verified', now(), now());

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', 'ae000000-0000-0000-0000-00000000000c', 'role', 'authenticated', 'aal', 'aal1')::text, true);

select throws_ok(
  $$select public.create_agent_api_token('Muse')$$,
  '42501', 'mfa verification required', 'aal1 cannot create tokens'
);

select throws_ok(
  $$select public.import_menu_plan('{"days": [{"date": "2026-12-09", "meals": {}}]}'::jsonb)$$,
  '42501', 'mfa verification required', 'aal1 cannot import menus'
);

reset role;

select * from finish();
rollback;
