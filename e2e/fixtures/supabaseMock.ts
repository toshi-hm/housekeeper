import type { Page, Route } from "@playwright/test";

/**
 * Lightweight in-process fake of the parts of the Supabase HTTP API (Auth + PostgREST)
 * that the app's hooks touch, so E2E specs can drive the authenticated flow
 * (add item -> consume -> shopping list, #516) and offline behavior (#518)
 * without a real Supabase project.
 *
 * This is intentionally NOT a faithful PostgREST re-implementation — it only
 * supports the small subset of query syntax the app actually generates
 * (`eq.`, `is.`, `not.is.`, `ilike.`/`or=`, `order=`, `limit=`, upsert via
 * `on_conflict`, and `Prefer: count=exact` HEAD requests for usage counts).
 * `supabase.rpc(...)` calls hit `rest/v1/rpc/<fn>`, which this mock has no
 * generic handling for (a bare RPC POST would just insert a bogus row into a
 * fake `rpc/<fn>` "table" and report success without applying any of the
 * function's real effects, #743) — RPCs the app depends on for E2E-visible
 * side effects need an explicit case below.
 * See e2e/README.md for the tradeoffs.
 */

const FAKE_USER_ID = "00000000-0000-4000-8000-000000000001";
const FAKE_USER_EMAIL = "e2e@example.test";

interface Filter {
  column: string;
  operator: string;
  value: string;
  negate: boolean;
}

type Row = Record<string, unknown>;
type Store = Record<string, Row[]>;

const nowIso = () => new Date().toISOString();

/** The subset of the import_menu_plan payload the mock reads (see src/types/menu.ts). */
interface MenuImportPayloadBody {
  days?: {
    date: string;
    meals?: Record<
      string,
      {
        name: string;
        description?: string | null;
        servings?: number | null;
        steps?: string[];
        ingredients?: {
          name: string;
          quantity?: number | null;
          unit?: string | null;
          item_id?: string | null;
          consume_amount?: number | null;
        }[];
      }[]
    >;
  }[];
  source?: string | null;
}

const base64UrlEncode = (value: Record<string, unknown>): string =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

/**
 * Builds a structurally-valid (but unsigned/unverified) fake JWT for the
 * session's access_token. @supabase/auth-js's `decodeJWT` requires exactly
 * 3 base64url segments and throws `AuthInvalidJwtError: Invalid JWT
 * structure` otherwise — a plain opaque string like "e2e-fake-access-token"
 * fails this check and breaks every E2E spec's login step (#658).
 */
const createFakeAccessToken = (): string => {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode({ alg: "HS256", typ: "JWT" });
  const payload = base64UrlEncode({
    sub: FAKE_USER_ID,
    email: FAKE_USER_EMAIL,
    role: "authenticated",
    aud: "authenticated",
    iat: now,
    exp: now + 3600,
  });
  const signature = base64UrlEncode({ sig: "e2e-fake" });
  return `${header}.${payload}.${signature}`;
};

const uuid = (): string => {
  // crypto.randomUUID is available in the Playwright-driven browser context.
  return crypto.randomUUID();
};

/**
 * Column DEFAULTs the real Postgres schema applies on insert that this
 * mock must replicate, since it has no schema/constraint awareness of its
 * own. Without this, a row inserted without an explicit value ends up with
 * the column simply absent (`undefined`) instead of the DB's default,
 * silently failing any later `.eq("status", ...)` filter that assumes it
 * (e.g. shopping_list_items.status defaults to 'planned' — see
 * supabase/migrations/20260430000007_create_shopping_list_items.sql) (#658).
 */
const ROW_DEFAULTS: Record<string, Row> = {
  shopping_list_items: { status: "planned" },
};

const createStore = (): Store => ({
  items: [],
  item_lots: [],
  consumption_logs: [],
  shopping_list_items: [],
  shopping_list_templates: [],
  shopping_list_template_items: [],
  categories: [
    {
      id: uuid(),
      user_id: FAKE_USER_ID,
      name: "Pantry",
      color: "#f97316",
      icon: null,
      created_at: nowIso(),
      updated_at: nowIso(),
    },
  ],
  storage_locations: [
    {
      id: uuid(),
      user_id: FAKE_USER_ID,
      name: "Fridge",
      icon: null,
      created_at: nowIso(),
      updated_at: nowIso(),
    },
  ],
  user_settings: [
    {
      user_id: FAKE_USER_ID,
      language: "en",
      expiry_warning_days: 3,
      default_unit: "pcs",
      notify_at: "08:00:00",
      created_at: nowIso(),
      updated_at: nowIso(),
    },
  ],
  notification_preferences: [],
  push_subscriptions: [],
  item_tags: [],
  items_to_tags: [],
  user_security_questions: [],
  menu_recipes: [],
  menu_recipe_ingredients: [],
});

const parseFilters = (searchParams: URLSearchParams): Filter[] => {
  const structuralKeys = new Set(["select", "order", "limit", "offset", "on_conflict", "columns"]);
  const filters: Filter[] = [];
  for (const [column, raw] of searchParams.entries()) {
    if (structuralKeys.has(column) || column === "or") continue;
    let value = raw;
    let negate = false;
    if (value.startsWith("not.")) {
      negate = true;
      value = value.slice(4);
    }
    const dotIndex = value.indexOf(".");
    if (dotIndex === -1) continue;
    const operator = value.slice(0, dotIndex);
    const operand = value.slice(dotIndex + 1);
    filters.push({ column, operator, value: operand, negate });
  }
  return filters;
};

const likeToRegExp = (pattern: string): RegExp => {
  const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, (c) =>
    c === "*" || c === "%" ? c : `\\${c}`,
  );
  return new RegExp(`^${escaped.replaceAll("%", ".*").replaceAll("*", ".*")}$`, "i");
};

const matchesFilter = (row: Row, filter: Filter): boolean => {
  const rowValue = row[filter.column];
  let result: boolean;
  switch (filter.operator) {
    case "eq":
      result = String(rowValue) === filter.value;
      break;
    case "is":
      result =
        filter.value === "null"
          ? rowValue === null || rowValue === undefined
          : String(rowValue) === filter.value;
      break;
    case "ilike":
    case "like":
      result = typeof rowValue === "string" && likeToRegExp(filter.value).test(rowValue);
      break;
    case "in": {
      const values = filter.value.replace(/^\(|\)$/g, "").split(",");
      result = values.includes(String(rowValue));
      break;
    }
    default:
      // Unsupported operator (gt/lt/etc.) — don't filter it out; this mock only
      // needs to support the narrow set of queries the app issues.
      result = true;
  }
  return filter.negate ? !result : result;
};

const matchesOrParam = (row: Row, orParam: string): boolean => {
  const inner = orParam.replace(/^\(/, "").replace(/\)$/, "");
  const conditions = inner.split(",");
  return conditions.some((cond) => {
    const [column, operator, ...rest] = cond.split(".");
    if (!column || !operator) return false;
    const value = rest.join(".").replace(/^"|"$/g, "");
    return matchesFilter(row, { column, operator, value, negate: false });
  });
};

const applyOrder = (rows: Row[], order: string | null): Row[] => {
  if (!order) return rows;
  const [column, direction] = order.split(".");
  if (!column) return rows;
  const sorted = [...rows].sort((a, b) => {
    const av = a[column];
    const bv = b[column];
    if (av === bv) return 0;
    if (av === null || av === undefined) return 1;
    if (bv === null || bv === undefined) return -1;
    return av > bv ? 1 : -1;
  });
  return direction === "desc" ? sorted.reverse() : sorted;
};

/**
 * Installs request interception for `**\/auth/v1/**`, `**\/rest/v1/**`, and
 * `**\/realtime/v1/**` on the given page, backed by an in-memory store.
 * Also pre-seeds a couple of master-data rows (one category, one storage
 * location) so the item form has something to show.
 */
export const installSupabaseMock = async (page: Page): Promise<Store> => {
  const store = createStore();

  await page.route("**/realtime/v1/**", (route: Route) => route.abort());

  await page.route("**/auth/v1/**", async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const user = {
      id: FAKE_USER_ID,
      aud: "authenticated",
      role: "authenticated",
      email: FAKE_USER_EMAIL,
      app_metadata: {},
      user_metadata: {},
      created_at: nowIso(),
    };
    const session = {
      access_token: createFakeAccessToken(),
      token_type: "bearer",
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      refresh_token: "e2e-fake-refresh-token",
      user,
    };

    if (url.pathname.endsWith("/auth/v1/token")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(session),
      });
      return;
    }
    if (url.pathname.endsWith("/auth/v1/user")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(user),
      });
      return;
    }
    if (url.pathname.endsWith("/auth/v1/logout")) {
      await route.fulfill({ status: 204, body: "" });
      return;
    }
    // Session bootstrap / misc endpoints (settings, etc.) — return something benign.
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(session),
    });
  });

  await page.route("**/rest/v1/**", async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const table = url.pathname.replace(/^.*\/rest\/v1\//, "");

    if (table === "rpc/delete_category_if_unused") {
      // Mirrors the delete_category_if_unused RPC (#1041): refuses (HK001) while a
      // non-deleted item still references the category, otherwise deletes the row.
      const body = (request.postDataJSON() as { p_id?: string }) ?? {};
      const inUse = (store.items ?? []).some(
        (i) => i.category_id === body.p_id && (i.deleted_at ?? null) === null,
      );
      if (inUse) {
        await route.fulfill({
          status: 400,
          contentType: "application/json",
          body: JSON.stringify({ code: "HK001", message: "category in use", details: null }),
        });
        return;
      }
      store.categories = (store.categories ?? []).filter((c) => c.id !== body.p_id);
      await route.fulfill({ status: 204, body: "" });
      return;
    }

    if (table === "rpc/save_recipe") {
      // Mirrors supabase/migrations/20260928000001_atomic_save_recipe.sql
      // (#1126): recipe upsert + recipe_items replacement, applied to the
      // in-memory store as if it ran in one transaction.
      const body =
        (request.postDataJSON() as {
          p_id?: string | null;
          p_name?: string;
          p_items?: { item_id: string; amount: number }[];
        }) ?? {};
      const recipesStore = (store.recipes ??= []);
      const itemsStore = (store.recipe_items ??= []);

      let recipeId = body.p_id ?? null;
      if (recipeId) {
        const existing = recipesStore.find((r) => r.id === recipeId && r.user_id === FAKE_USER_ID);
        if (!existing) {
          await route.fulfill({ status: 404, body: "" });
          return;
        }
        existing.name = body.p_name;
        existing.updated_at = nowIso();
      } else {
        recipeId = uuid();
        recipesStore.push({
          id: recipeId,
          user_id: FAKE_USER_ID,
          name: body.p_name,
          created_at: nowIso(),
          updated_at: nowIso(),
        });
      }

      store.recipe_items = itemsStore.filter((ri) => ri.recipe_id !== recipeId);
      for (const item of body.p_items ?? []) {
        store.recipe_items.push({
          id: uuid(),
          recipe_id: recipeId,
          item_id: item.item_id,
          amount: item.amount,
          created_at: nowIso(),
        });
      }

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(recipeId),
      });
      return;
    }

    if (table === "rpc/bulk_consume_items") {
      // Mirrors supabase/migrations/20260805000002_atomic_bulk_consume_items.sql
      // (#743): consumption_logs insert + item_lots delete + items reset, all
      // applied to the in-memory store as if it ran in one transaction.
      const body = (request.postDataJSON() as { p_item_ids?: string[] }) ?? {};
      const ids = new Set(body.p_item_ids ?? []);
      const itemsStore = (store.items ??= []);
      const lotsStore = (store.item_lots ??= []);
      const logsStore = (store.consumption_logs ??= []);

      for (const lot of lotsStore) {
        if (!ids.has(String(lot.item_id))) continue;
        const item = itemsStore.find((i) => i.id === lot.item_id);
        const contentAmount = (item?.content_amount as number | undefined) ?? 1;
        const units = (lot.units as number | undefined) ?? 0;
        const openedRemaining = (lot.opened_remaining as number | null | undefined) ?? null;
        const deltaAmount =
          openedRemaining !== null
            ? Math.max(0, units - 1) * contentAmount + openedRemaining
            : units * contentAmount;
        if (deltaAmount <= 0) continue;
        logsStore.push({
          id: uuid(),
          user_id: FAKE_USER_ID,
          item_id: lot.item_id,
          delta_amount: deltaAmount,
          delta_unit: (item?.content_unit as string | undefined) ?? "個",
          units_before: units,
          units_after: 0,
          opened_remaining_before: openedRemaining,
          opened_remaining_after: null,
          occurred_at: nowIso(),
        });
      }

      store.item_lots = lotsStore.filter((lot) => !ids.has(String(lot.item_id)));
      for (const item of itemsStore) {
        if (!ids.has(String(item.id))) continue;
        item.units = 0;
        item.opened_remaining = null;
        item.expiry_date = null;
        item.updated_at = nowIso();
      }

      await route.fulfill({ status: 204, body: "" });
      return;
    }

    if (table === "rpc/import_items_batch") {
      // Mirrors the user-visible effects of import_items_batch from
      // supabase/migrations/20260731000001_atomic_import_items.sql (#694).
      // This deliberately covers only the insert path needed by the backup
      // round-trip E2E; overwrite/duplicate and transaction rollback semantics
      // remain the real database function's responsibility.
      const body =
        (request.postDataJSON() as {
          p_items?: Row[];
          p_duplicate_strategy?: string;
        }) ?? {};
      const results: Row[] = [];
      const strategy = body.p_duplicate_strategy;
      const itemsStore = (store.items ??= []);
      const lotsStore = (store.item_lots ??= []);

      for (const input of body.p_items ?? []) {
        const barcode = input.barcode;
        const existing =
          typeof barcode === "string"
            ? itemsStore.find((item) => item.barcode === barcode && item.deleted_at == null)
            : undefined;
        if (existing && strategy === "skip") {
          results.push({ item_id: existing.id, action: "skipped" });
          continue;
        }

        const itemId = uuid();
        const { lots: inputLots, ...itemValues } = input;
        const item: Row = {
          id: itemId,
          user_id: FAKE_USER_ID,
          created_at: nowIso(),
          updated_at: nowIso(),
          auto_reorder: false,
          ...itemValues,
          barcode: barcode ?? null,
        };
        itemsStore.push(item);

        const lots = Array.isArray(inputLots) ? inputLots : [];
        for (const value of lots) {
          const lot = value as Row;
          lotsStore.push({
            id: uuid(),
            user_id: FAKE_USER_ID,
            item_id: itemId,
            created_at: nowIso(),
            updated_at: nowIso(),
            ...lot,
          });
        }
        results.push({ item_id: itemId, action: "created" });
      }

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(results),
      });
      return;
    }

    if (table === "rpc/import_menu_plan") {
      // Minimal mirror of import_menu_plan (supabase/migrations/20261208100000_create_agent_menus.sql,
      // #1355): each written meal replaces that day's slot (existing recipes and their ingredients
      // are deleted), omitted meals are kept. No validation or automatic stock linking.
      const payload =
        (request.postDataJSON() as { p_payload?: MenuImportPayloadBody })?.p_payload ?? null;
      const days = payload?.days ?? [];
      let recipeCount = 0;
      for (const day of days) {
        for (const [slot, recipes] of Object.entries(day.meals ?? {})) {
          const removedIds = new Set(
            (store.menu_recipes ?? [])
              .filter((r) => r.planned_date === day.date && r.meal_slot === slot)
              .map((r) => r.id),
          );
          store.menu_recipes = (store.menu_recipes ?? []).filter((r) => !removedIds.has(r.id));
          store.menu_recipe_ingredients = (store.menu_recipe_ingredients ?? []).filter(
            (i) => !removedIds.has(i.recipe_id),
          );
          recipes.forEach((recipe, position) => {
            const recipeId = uuid();
            store.menu_recipes!.push({
              id: recipeId,
              user_id: FAKE_USER_ID,
              planned_date: day.date,
              meal_slot: slot,
              position,
              name: recipe.name,
              description: recipe.description ?? null,
              servings: recipe.servings ?? null,
              steps: recipe.steps ?? [],
              source: payload?.source ?? null,
              cooked_at: null,
              image_path: null,
              created_at: nowIso(),
              updated_at: nowIso(),
            });
            (recipe.ingredients ?? []).forEach((ingredient, index) => {
              store.menu_recipe_ingredients!.push({
                id: uuid(),
                recipe_id: recipeId,
                position: index,
                name: ingredient.name,
                quantity: ingredient.quantity ?? null,
                unit: ingredient.unit ?? null,
                item_id: ingredient.item_id ?? null,
                consume_amount: ingredient.consume_amount ?? null,
              });
            });
            recipeCount++;
          });
        }
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ days: days.length, recipes: recipeCount, linked: 0 }),
      });
      return;
    }

    if (!(table in store)) store[table] = [];
    const rows = store[table]!;
    const method = request.method();
    const accept = request.headers().accept ?? "";
    const wantsSingle = accept.includes("vnd.pgrst.object+json");
    const filters = parseFilters(url.searchParams);
    const orParam = url.searchParams.get("or");

    const matches = (row: Row) =>
      filters.every((f) => matchesFilter(row, f)) && (!orParam || matchesOrParam(row, orParam));

    if (method === "HEAD" || method === "GET") {
      let result = rows.filter(matches);
      // The only embedded resource the app selects: menu_recipes -> menu_recipe_ingredients (#1355)
      if (
        table === "menu_recipes" &&
        (url.searchParams.get("select") ?? "").includes("menu_recipe_ingredients(")
      ) {
        result = result.map((row) => ({
          ...row,
          menu_recipe_ingredients: (store.menu_recipe_ingredients ?? []).filter(
            (ingredient) => ingredient.recipe_id === row.id,
          ),
        }));
      }
      result = applyOrder(result, url.searchParams.get("order"));
      const limitParam = url.searchParams.get("limit");
      if (limitParam) result = result.slice(0, Number(limitParam));

      if (method === "HEAD") {
        await route.fulfill({
          status: 200,
          headers: { "content-range": `0-0/${result.length}` },
          body: "",
        });
        return;
      }

      if (wantsSingle) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(result[0] ?? null),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(result),
      });
      return;
    }

    if (method === "POST") {
      const body = request.postDataJSON() as Row | Row[];
      const inputRows = Array.isArray(body) ? body : [body];
      const prefer = request.headers().prefer ?? "";
      const isUpsert = prefer.includes("resolution=");
      const inserted: Row[] = [];
      for (const input of inputRows) {
        let existingIndex = -1;
        if (isUpsert && input.id) {
          existingIndex = rows.findIndex((r) => r.id === input.id);
        }
        if (existingIndex >= 0) {
          const merged = { ...rows[existingIndex], ...input, updated_at: nowIso() };
          rows[existingIndex] = merged;
          inserted.push(merged);
        } else {
          const row: Row = {
            id: uuid(),
            created_at: nowIso(),
            updated_at: nowIso(),
            ...ROW_DEFAULTS[table],
            ...input,
          };
          rows.push(row);
          inserted.push(row);
        }
      }
      const responseBody = Array.isArray(body) ? inserted : (inserted[0] ?? null);
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify(wantsSingle ? (inserted[0] ?? null) : responseBody),
      });
      return;
    }

    if (method === "PATCH") {
      const body = request.postDataJSON() as Row;
      const updated: Row[] = [];
      for (let i = 0; i < rows.length; i++) {
        if (matches(rows[i]!)) {
          rows[i] = { ...rows[i], ...body };
          updated.push(rows[i]!);
        }
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(wantsSingle ? (updated[0] ?? null) : updated),
      });
      return;
    }

    if (method === "DELETE") {
      const removed: Row[] = [];
      store[table] = rows.filter((row) => {
        if (matches(row)) {
          removed.push(row);
          return false;
        }
        return true;
      });
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(wantsSingle ? (removed[0] ?? null) : removed),
      });
      return;
    }

    await route.fulfill({ status: 405, body: "" });
  });

  return store;
};

/** Navigates to `/login`, signs in through the real form, and waits for the dashboard. */
export const loginAsFakeUser = async (page: Page): Promise<void> => {
  await page.goto("/login");
  await page.locator("#email").fill(FAKE_USER_EMAIL);
  await page.locator("#password").fill("e2e-password-not-checked");
  await page.locator('form button[type="submit"]').click();
  // The dashboard route has an optional search-params schema (filters), so
  // match an optional trailing query string too instead of requiring the
  // URL to end exactly at "/".
  await page.waitForURL(/\/(\?.*)?$/);
};
