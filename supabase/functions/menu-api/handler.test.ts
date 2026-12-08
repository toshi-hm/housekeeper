import assert from "node:assert/strict";

import type { AgentContext } from "./auth.ts";
import { sha256Hex } from "./auth.ts";
import {
  type ImportResult,
  type MenuApiDb,
  MenuImportRejectedError,
  type MenuRecipeRecord,
} from "./db.ts";
import { createHandler, groupMenusByDay, MAX_BODY_BYTES, resolveRoute } from "./index.ts";
import type { MealSlot, MenuImportPayload } from "./validation.ts";

const TOKEN = "hkp_fake-key-for-tests";
const AGENT: AgentContext = {
  tokenId: "token-1",
  userId: "user-1",
  householdId: "household-1",
  name: "Muse",
};

interface Calls {
  resolveToken: string[];
  checkRateLimit: string[];
  listInventory: string[];
  listMenus: Array<[string, string, string]>;
  importMenuPlan: Array<[string, string, MenuImportPayload, string]>;
  deleteMenus: Array<[string, string, MealSlot | null]>;
}

interface FakeOptions {
  validHash?: string;
  rateLimited?: boolean;
  menus?: MenuRecipeRecord[];
  importResult?: ImportResult | Error;
}

const createFakeDb = async (options: FakeOptions = {}) => {
  const validHash = options.validHash ?? (await sha256Hex(TOKEN));
  const calls: Calls = {
    resolveToken: [],
    checkRateLimit: [],
    listInventory: [],
    listMenus: [],
    importMenuPlan: [],
    deleteMenus: [],
  };
  const db: MenuApiDb = {
    resolveToken: (hash) => {
      calls.resolveToken.push(hash);
      return Promise.resolve(hash === validHash ? AGENT : null);
    },
    checkRateLimit: (tokenId) => {
      calls.checkRateLimit.push(tokenId);
      return Promise.resolve(
        options.rateLimited
          ? { allowed: false, retryAfterSeconds: 42 }
          : { allowed: true, retryAfterSeconds: 0 },
      );
    },
    listInventory: (householdId) => {
      calls.listInventory.push(householdId);
      return Promise.resolve([
        {
          id: "item-1",
          name: "鮭",
          quantity: 2,
          unit: "切れ",
          expiry_date: "2026-12-10",
          item_type: "food",
        },
      ]);
    },
    listMenus: (householdId, from, to) => {
      calls.listMenus.push([householdId, from, to]);
      return Promise.resolve(options.menus ?? []);
    },
    importMenuPlan: (householdId, userId, payload, source) => {
      calls.importMenuPlan.push([householdId, userId, payload, source]);
      const result = options.importResult ?? { days: 1, recipes: 2, linked: 1 };
      return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
    },
    deleteMenus: (householdId, date, slot) => {
      calls.deleteMenus.push([householdId, date, slot]);
      return Promise.resolve(3);
    },
  };
  return { db, calls, handler: createHandler(() => db) };
};

const request = (
  path: string,
  init: { method?: string; body?: string; token?: string | null } = {},
): Request => {
  const headers: Record<string, string> = {};
  const token = init.token === undefined ? TOKEN : init.token;
  if (token !== null) headers.Authorization = `Bearer ${token}`;
  return new Request(`https://example.test/functions/v1/menu-api${path}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body,
  });
};

const json = async (response: Response) => (await response.json()) as Record<string, unknown>;

const validPayload = {
  days: [
    {
      date: "2026-12-09",
      meals: {
        breakfast: [],
        dinner: [{ name: "鮭の塩焼き", ingredients: [{ name: "鮭", quantity: 2, unit: "切れ" }] }],
      },
    },
  ],
};

Deno.test("menu-api - responds to preflight without auth", async () => {
  const { handler, calls } = await createFakeDb();
  const response = await handler(request("/menus", { method: "OPTIONS", token: null }));
  assert.strictEqual(response.status, 200);
  assert.match(response.headers.get("Access-Control-Allow-Methods") ?? "", /PUT/);
  assert.deepStrictEqual(calls.resolveToken, []);
});

Deno.test("menu-api - 401 without Authorization header", async () => {
  const { handler, calls } = await createFakeDb();
  const response = await handler(request("/inventory", { token: null }));
  assert.strictEqual(response.status, 401);
  assert.deepStrictEqual(calls.resolveToken, []);
});

Deno.test("menu-api - 401 for a token without the hkp_ prefix (not sent to the DB)", async () => {
  const { handler, calls } = await createFakeDb();
  const response = await handler(request("/inventory", { token: "eyJhbGciOi.jwt.token" }));
  assert.strictEqual(response.status, 401);
  assert.deepStrictEqual(calls.resolveToken, []);
});

Deno.test("menu-api - 401 for an unknown / revoked token, looked up by sha256 hash", async () => {
  const { handler, calls } = await createFakeDb();
  const response = await handler(
    request("/inventory", { token: "hkp_unknown-fake-key-for-tests" }),
  );
  assert.strictEqual(response.status, 401);
  assert.deepStrictEqual(calls.resolveToken, [await sha256Hex("hkp_unknown-fake-key-for-tests")]);
  assert.deepStrictEqual(calls.checkRateLimit, []);
});

Deno.test("menu-api - 429 with Retry-After when rate limited", async () => {
  const { handler, calls } = await createFakeDb({ rateLimited: true });
  const response = await handler(request("/inventory"));
  assert.strictEqual(response.status, 429);
  assert.strictEqual(response.headers.get("Retry-After"), "42");
  assert.deepStrictEqual(calls.checkRateLimit, ["token-1"]);
  assert.deepStrictEqual(calls.listInventory, []);
});

Deno.test("menu-api - 404 for unknown paths", async () => {
  const { handler } = await createFakeDb();
  for (const path of ["", "/recipes", "/menus/extra"]) {
    const response = await handler(request(path));
    assert.strictEqual(response.status, 404, path);
  }
});

Deno.test("menu-api - 405 for unsupported methods", async () => {
  const { handler } = await createFakeDb();
  const inventory = await handler(request("/inventory", { method: "POST" }));
  assert.strictEqual(inventory.status, 405);
  assert.strictEqual(inventory.headers.get("Allow"), "GET");
  const menus = await handler(request("/menus", { method: "PATCH" }));
  assert.strictEqual(menus.status, 405);
});

Deno.test("menu-api - GET /inventory scopes by the token's household", async () => {
  const { handler, calls } = await createFakeDb();
  const response = await handler(request("/inventory"));
  assert.strictEqual(response.status, 200);
  const body = await json(response);
  assert.deepStrictEqual(calls.listInventory, ["household-1"]);
  assert.strictEqual((body.items as unknown[]).length, 1);
});

Deno.test("menu-api - GET /menus validates from/to and the 31-day limit", async () => {
  const { handler, calls } = await createFakeDb();
  const missing = await handler(request("/menus"));
  assert.strictEqual(missing.status, 400);
  const missingBody = await json(missing);
  assert.deepStrictEqual(
    (missingBody.issues as Array<{ path: string }>).map((i) => i.path),
    ["from", "to"],
  );

  const reversed = await handler(request("/menus?from=2026-12-10&to=2026-12-09"));
  assert.strictEqual(reversed.status, 400);

  const tooLong = await handler(request("/menus?from=2026-12-01&to=2027-01-01"));
  assert.strictEqual(tooLong.status, 400);

  const ok31 = await handler(request("/menus?from=2026-12-01&to=2026-12-31"));
  assert.strictEqual(ok31.status, 200);
  assert.deepStrictEqual(calls.listMenus, [["household-1", "2026-12-01", "2026-12-31"]]);
});

const record = (overrides: Partial<MenuRecipeRecord>): MenuRecipeRecord => ({
  id: "r1",
  planned_date: "2026-12-09",
  meal_slot: "dinner",
  position: 0,
  name: "鮭の塩焼き",
  description: null,
  servings: 2,
  ingredients: [],
  steps: [],
  source: "Muse",
  cooked_at: null,
  ...overrides,
});

Deno.test("menu-api - GET /menus returns the §3.1 days shape with ids and cooked_at", async () => {
  const { handler } = await createFakeDb({
    menus: [
      record({ id: "r2", planned_date: "2026-12-10", meal_slot: "lunch" }),
      record({ id: "r1", cooked_at: "2026-12-09T10:00:00Z" }),
    ],
  });
  const response = await handler(request("/menus?from=2026-12-09&to=2026-12-10"));
  assert.strictEqual(response.status, 200);
  const body = await json(response);
  const days = body.days as Array<{ date: string; meals: Record<string, Array<{ id: string }>> }>;
  assert.deepStrictEqual(
    days.map((d) => d.date),
    ["2026-12-09", "2026-12-10"],
  );
  assert.strictEqual(days[0]?.meals.dinner?.[0]?.id, "r1");
  assert.deepStrictEqual(days[0]?.meals.breakfast, []);
  assert.strictEqual(days[1]?.meals.lunch?.[0]?.id, "r2");
  const recipe = days[0]?.meals.dinner?.[0] as Record<string, unknown>;
  assert.strictEqual(recipe.cooked_at, "2026-12-09T10:00:00Z");
  assert.ok(!("planned_date" in recipe));
});

Deno.test("menu-api - PUT /menus imports with the token's household/user and default source", async () => {
  const { handler, calls } = await createFakeDb();
  const response = await handler(
    request("/menus", { method: "PUT", body: JSON.stringify(validPayload) }),
  );
  assert.strictEqual(response.status, 200);
  assert.deepStrictEqual(await json(response), {
    imported: { days: 1, recipes: 2 },
    linked: 1,
  });
  assert.strictEqual(calls.importMenuPlan.length, 1);
  const [householdId, userId, payload, source] = calls.importMenuPlan[0]!;
  assert.strictEqual(householdId, "household-1");
  assert.strictEqual(userId, "user-1");
  assert.strictEqual(source, "Muse");
  assert.strictEqual(payload.days[0]?.meals.dinner?.[0]?.name, "鮭の塩焼き");
});

Deno.test("menu-api - PUT /menus rejects invalid JSON and non-object bodies", async () => {
  const { handler, calls } = await createFakeDb();
  for (const body of ["{nope", "null", "[]"]) {
    const response = await handler(request("/menus", { method: "PUT", body }));
    assert.strictEqual(response.status, 400, body);
  }
  assert.deepStrictEqual(calls.importMenuPlan, []);
});

Deno.test("menu-api - PUT /menus returns 400 with issue paths for schema errors", async () => {
  const { handler, calls } = await createFakeDb();
  const response = await handler(
    request("/menus", {
      method: "PUT",
      body: JSON.stringify({
        days: [{ date: "2026-12-09", meals: { dinner: [{ name: "" }], snack: [] } }],
      }),
    }),
  );
  assert.strictEqual(response.status, 400);
  const body = await json(response);
  const paths = (body.issues as Array<{ path: string }>).map((i) => i.path);
  assert.ok(paths.includes("days[0].meals.dinner[0].name"), paths.join(","));
  assert.ok(paths.includes("days[0].meals"), paths.join(","));

  const duplicate = await handler(
    request("/menus", {
      method: "PUT",
      body: JSON.stringify({
        days: [
          { date: "2026-12-09", meals: {} },
          { date: "2026-12-09", meals: {} },
        ],
      }),
    }),
  );
  assert.strictEqual(duplicate.status, 400);
  const duplicateBody = await json(duplicate);
  assert.deepStrictEqual(
    (duplicateBody.issues as Array<{ path: string }>).map((i) => i.path),
    ["days[1].date"],
  );
  assert.deepStrictEqual(calls.importMenuPlan, []);
});

Deno.test("menu-api - PUT /menus maps RPC validation errors to 400", async () => {
  const { handler } = await createFakeDb({
    importResult: new MenuImportRejectedError("days contains duplicate dates"),
  });
  const response = await handler(
    request("/menus", { method: "PUT", body: JSON.stringify(validPayload) }),
  );
  assert.strictEqual(response.status, 400);
});

Deno.test("menu-api - unexpected DB errors become 500", async () => {
  const { handler } = await createFakeDb({ importResult: new Error("connection reset") });
  const response = await handler(
    request("/menus", { method: "PUT", body: JSON.stringify(validPayload) }),
  );
  assert.strictEqual(response.status, 500);
  assert.deepStrictEqual(await json(response), { error: "Internal server error" });
});

Deno.test("menu-api - PUT /menus rejects oversized bodies with 413", async () => {
  const { handler, calls } = await createFakeDb();
  const response = await handler(
    request("/menus", { method: "PUT", body: "x".repeat(MAX_BODY_BYTES + 1) }),
  );
  assert.strictEqual(response.status, 413);
  assert.deepStrictEqual(calls.importMenuPlan, []);
});

Deno.test("menu-api - DELETE /menus deletes a day or a slot in the token's household", async () => {
  const { handler, calls } = await createFakeDb();
  const day = await handler(request("/menus?date=2026-12-09", { method: "DELETE" }));
  assert.strictEqual(day.status, 200);
  assert.deepStrictEqual(await json(day), { deleted: 3 });

  const slot = await handler(request("/menus?date=2026-12-09&slot=dinner", { method: "DELETE" }));
  assert.strictEqual(slot.status, 200);

  assert.deepStrictEqual(calls.deleteMenus, [
    ["household-1", "2026-12-09", null],
    ["household-1", "2026-12-09", "dinner"],
  ]);
});

Deno.test("menu-api - DELETE /menus validates date and slot", async () => {
  const { handler, calls } = await createFakeDb();
  const noDate = await handler(request("/menus", { method: "DELETE" }));
  assert.strictEqual(noDate.status, 400);
  const badSlot = await handler(request("/menus?date=2026-12-09&slot=snack", { method: "DELETE" }));
  assert.strictEqual(badSlot.status, 400);
  assert.deepStrictEqual(calls.deleteMenus, []);
});

Deno.test("resolveRoute - handles both gateway and local paths", () => {
  assert.strictEqual(resolveRoute("/functions/v1/menu-api/menus"), "menus");
  assert.strictEqual(resolveRoute("/menu-api/inventory"), "inventory");
  assert.strictEqual(resolveRoute("/menu-api"), null);
  assert.strictEqual(resolveRoute("/menu-api/menus/1"), null);
});

Deno.test("groupMenusByDay - groups by date and slot, keeping order", () => {
  const days = groupMenusByDay([
    record({ id: "a", meal_slot: "dinner" }),
    record({ id: "b", meal_slot: "dinner", position: 1 }),
    record({ id: "c", meal_slot: "breakfast" }),
  ]);
  assert.strictEqual(days.length, 1);
  assert.deepStrictEqual(
    days[0]?.meals.dinner.map((r) => r.id),
    ["a", "b"],
  );
  assert.deepStrictEqual(
    days[0]?.meals.breakfast.map((r) => r.id),
    ["c"],
  );
});
