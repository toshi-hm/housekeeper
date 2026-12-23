import assert from "node:assert/strict";

import { createSupabaseMenuApiDb, MenuImportRejectedError } from "./db.ts";

// service role クライアント（RLS なし）なので、全クエリに household_id 条件が付くことを確認する。

interface Call {
  table: string;
  method: string;
  args: unknown[];
}

interface Response {
  data: unknown;
  error: { message: string; code?: string } | null;
}

const createFakeClient = (
  responses: { table?: Response; rpc?: Response; storage?: Response } = {},
) => {
  const calls: Call[] = [];
  const tableResponse = responses.table ?? { data: [], error: null };
  const rpcResponse = responses.rpc ?? { data: null, error: null };
  const from = (table: string) => {
    const builder: Record<string, unknown> = {};
    const chain =
      (method: string) =>
      (...args: unknown[]) => {
        calls.push({ table, method, args });
        return builder;
      };
    for (const method of [
      "select",
      "eq",
      "is",
      "in",
      "gte",
      "lte",
      "order",
      "range",
      "delete",
      "update",
    ]) {
      builder[method] = chain(method);
    }
    builder.maybeSingle = () => {
      calls.push({ table, method: "maybeSingle", args: [] });
      return Promise.resolve(tableResponse);
    };
    builder.then = (resolve: (v: Response) => void, reject?: (e: unknown) => void) =>
      Promise.resolve(tableResponse).then(resolve, reject);
    return builder;
  };
  const rpc = (fn: string, args: unknown) => {
    calls.push({ table: `rpc:${fn}`, method: "rpc", args: [args] });
    return Promise.resolve(rpcResponse);
  };
  const storageResponse = responses.storage ?? { data: {}, error: null };
  const storage = {
    from: (bucket: string) => ({
      upload: (...args: unknown[]) => {
        calls.push({ table: `storage:${bucket}`, method: "upload", args });
        return Promise.resolve(storageResponse);
      },
      remove: (...args: unknown[]) => {
        calls.push({ table: `storage:${bucket}`, method: "remove", args });
        return Promise.resolve(storageResponse);
      },
    }),
  };
  // deno-lint-ignore no-explicit-any
  return { client: { from, rpc, storage } as any, calls };
};

const hasEq = (calls: Call[], table: string, column: string, value: unknown) =>
  calls.some(
    (c) => c.table === table && c.method === "eq" && c.args[0] === column && c.args[1] === value,
  );

Deno.test(
  "listInventory - household filter, excludes archived, maps remaining quantity",
  async () => {
    const { client, calls } = createFakeClient({
      table: {
        data: [
          {
            id: "i1",
            name: "牛乳",
            units: 2,
            content_amount: 1000,
            content_unit: "mL",
            opened_remaining: 300,
            expiry_date: null,
            item_type: "food",
          },
        ],
        error: null,
      },
    });
    const items = await createSupabaseMenuApiDb(client).listInventory("hh-1");
    assert.ok(hasEq(calls, "items", "household_id", "hh-1"));
    assert.ok(
      calls.some((c) => c.method === "is" && c.args[0] === "deleted_at" && c.args[1] === null),
    );
    assert.deepStrictEqual(items, [
      { id: "i1", name: "牛乳", quantity: 1300, unit: "mL", expiry_date: null, item_type: "food" },
    ]);
  },
);

Deno.test(
  "listInventory - resolves the type from the category and drops stale expiry",
  async () => {
    const row = {
      units: 1,
      content_amount: 1,
      content_unit: "個",
      opened_remaining: null,
      expiry_date: "2026-01-01",
      item_type: null,
    };
    const { client, calls } = createFakeClient({
      table: {
        data: [
          { ...row, id: "i1", name: "洗剤", categories: { kind: "daily_goods" } },
          { ...row, id: "i2", name: "卵", categories: { kind: "food" } },
          { ...row, id: "i3", name: "未分類", categories: null },
        ],
        error: null,
      },
    });
    const items = await createSupabaseMenuApiDb(client).listInventory("hh-1");
    assert.ok(
      calls.some((c) => c.method === "select" && String(c.args[0]).includes("categories(kind)")),
    );
    assert.deepStrictEqual(
      items.map(({ name, item_type, expiry_date }) => [name, item_type, expiry_date]),
      [
        ["洗剤", "daily_goods", null],
        ["卵", "food", "2026-01-01"],
        ["未分類", "food", "2026-01-01"],
      ],
    );
  },
);

Deno.test("listMenus - household filter and date range", async () => {
  const { client, calls } = createFakeClient({
    table: {
      data: [
        {
          id: "r1",
          planned_date: "2026-12-09",
          meal_slot: "dinner",
          position: 0,
          name: "鮭",
          description: null,
          servings: "2.00",
          steps: ["焼く"],
          source: "Muse",
          cooked_at: null,
          menu_recipe_ingredients: [
            {
              id: "g2",
              position: 1,
              name: "塩",
              quantity: null,
              unit: null,
              item_id: null,
              consume_amount: null,
            },
            {
              id: "g1",
              position: 0,
              name: "鮭",
              quantity: "2.00",
              unit: "切れ",
              item_id: "i1",
              consume_amount: 2,
            },
          ],
        },
      ],
      error: null,
    },
  });
  const records = await createSupabaseMenuApiDb(client).listMenus(
    "hh-1",
    "2026-12-09",
    "2026-12-10",
  );
  assert.ok(hasEq(calls, "menu_recipes", "household_id", "hh-1"));
  assert.ok(calls.some((c) => c.method === "gte" && c.args[1] === "2026-12-09"));
  assert.ok(calls.some((c) => c.method === "lte" && c.args[1] === "2026-12-10"));
  assert.strictEqual(records[0]?.servings, 2);
  assert.deepStrictEqual(
    records[0]?.ingredients.map((i) => [i.id, i.quantity]),
    [
      ["g1", 2],
      ["g2", null],
    ],
  );
});

Deno.test("deleteMenus - household filter, slot only when given", async () => {
  const day = createFakeClient({ table: { data: [{ id: "a" }, { id: "b" }], error: null } });
  assert.strictEqual(
    await createSupabaseMenuApiDb(day.client).deleteMenus("hh-1", "2026-12-09", null),
    2,
  );
  assert.ok(hasEq(day.calls, "menu_recipes", "household_id", "hh-1"));
  assert.ok(hasEq(day.calls, "menu_recipes", "planned_date", "2026-12-09"));
  assert.ok(!day.calls.some((c) => c.args[0] === "meal_slot"));

  const slot = createFakeClient();
  await createSupabaseMenuApiDb(slot.client).deleteMenus("hh-1", "2026-12-09", "lunch");
  assert.ok(hasEq(slot.calls, "menu_recipes", "household_id", "hh-1"));
  assert.ok(hasEq(slot.calls, "menu_recipes", "meal_slot", "lunch"));
});

Deno.test("importMenuPlan - passes household/user/default source to the service RPC", async () => {
  const { client, calls } = createFakeClient({
    rpc: { data: { days: 1, recipes: 2, linked: 1 }, error: null },
  });
  const payload = { days: [{ date: "2026-12-09", meals: {} }] };
  const result = await createSupabaseMenuApiDb(client).importMenuPlan(
    "hh-1",
    "u-1",
    payload,
    "Muse",
  );
  assert.deepStrictEqual(result, { days: 1, recipes: 2, linked: 1 });
  assert.deepStrictEqual(calls, [
    {
      table: "rpc:agent_api_import_menu_plan",
      method: "rpc",
      args: [{ p_household: "hh-1", p_user: "u-1", p_payload: payload, p_default_source: "Muse" }],
    },
  ]);
});

Deno.test("importMenuPlan - 22023 / 23514 / 22003 become MenuImportRejectedError", async () => {
  for (const code of ["22023", "23514", "22003"]) {
    const message = 'violates check constraint "menu_recipe_ingredients_quantity_check"';
    const { client } = createFakeClient({ rpc: { data: null, error: { message, code } } });
    await assert.rejects(
      createSupabaseMenuApiDb(client).importMenuPlan("hh", "u", { days: [] }, "x"),
      (error: unknown) =>
        error instanceof MenuImportRejectedError &&
        // 制約名は 22023（自前の検証メッセージ）以外では外に出さない
        (code === "22023") === error.message.includes("menu_recipe_ingredients_quantity_check"),
    );
  }
  const { client } = createFakeClient({
    rpc: { data: null, error: { message: "boom", code: "XX000" } },
  });
  await assert.rejects(
    createSupabaseMenuApiDb(client).importMenuPlan("hh", "u", { days: [] }, "x"),
    (error: unknown) => error instanceof Error && !(error instanceof MenuImportRejectedError),
  );
});

Deno.test("resolveToken - maps the RPC row, null when not found", async () => {
  const found = createFakeClient({
    rpc: {
      data: [{ token_id: "t1", user_id: "u1", household_id: "h1", name: "Muse" }],
      error: null,
    },
  });
  assert.deepStrictEqual(await createSupabaseMenuApiDb(found.client).resolveToken("hash"), {
    tokenId: "t1",
    userId: "u1",
    householdId: "h1",
    name: "Muse",
  });
  assert.deepStrictEqual(found.calls[0]?.args, [{ p_token_hash: "hash" }]);

  const missing = createFakeClient({ rpc: { data: [], error: null } });
  assert.strictEqual(await createSupabaseMenuApiDb(missing.client).resolveToken("hash"), null);
});

Deno.test("checkRateLimit - fails closed on RPC error", async () => {
  const { client } = createFakeClient({ rpc: { data: null, error: { message: "down" } } });
  assert.deepStrictEqual(await createSupabaseMenuApiDb(client).checkRateLimit("t1"), {
    allowed: false,
    retryAfterSeconds: 60,
  });
  const ok = createFakeClient({
    rpc: { data: [{ allowed: true, retry_after_seconds: 0 }], error: null },
  });
  assert.deepStrictEqual(await createSupabaseMenuApiDb(ok.client).checkRateLimit("t1"), {
    allowed: true,
    retryAfterSeconds: 0,
  });
});

Deno.test("listMenus - has_image reflects image_path without exposing it", async () => {
  const base = {
    planned_date: "2026-12-09",
    meal_slot: "dinner",
    position: 0,
    name: "鮭",
    description: null,
    servings: null,
    steps: [],
    source: null,
    cooked_at: null,
    menu_recipe_ingredients: [],
  };
  const { client, calls } = createFakeClient({
    table: {
      data: [
        { ...base, id: "r1", image_path: "hh-1/r1/a.webp" },
        { ...base, id: "r2", image_path: null },
      ],
      error: null,
    },
  });
  const records = await createSupabaseMenuApiDb(client).listMenus(
    "hh-1",
    "2026-12-09",
    "2026-12-09",
  );
  assert.deepStrictEqual(
    records.map((r) => [r.id, r.has_image]),
    [
      ["r1", true],
      ["r2", false],
    ],
  );
  assert.ok(!("image_path" in (records[0] as unknown as Record<string, unknown>)));
  assert.ok(calls.some((c) => c.method === "select" && String(c.args[0]).includes("image_path")));
});

Deno.test(
  "listRecipeSummaries - household filter and dates, no query for empty dates",
  async () => {
    const { client, calls } = createFakeClient({
      table: {
        data: [
          { id: "r1", planned_date: "2026-12-09", meal_slot: "dinner", position: 0, name: "鮭" },
        ],
        error: null,
      },
    });
    const db = createSupabaseMenuApiDb(client);
    assert.deepStrictEqual(await db.listRecipeSummaries("hh-1", ["2026-12-09"]), [
      { id: "r1", date: "2026-12-09", slot: "dinner", position: 0, name: "鮭" },
    ]);
    assert.ok(hasEq(calls, "menu_recipes", "household_id", "hh-1"));
    assert.ok(
      calls.some(
        (c) => c.method === "in" && c.args[0] === "planned_date" && Array.isArray(c.args[1]),
      ),
    );
    const before = calls.length;
    assert.deepStrictEqual(await db.listRecipeSummaries("hh-1", []), []);
    assert.strictEqual(calls.length, before);
  },
);

Deno.test("getRecipeImagePath - household filter, null when the recipe is missing", async () => {
  const found = createFakeClient({ table: { data: { image_path: "hh-1/r1/a.png" }, error: null } });
  assert.deepStrictEqual(
    await createSupabaseMenuApiDb(found.client).getRecipeImagePath("hh-1", "r1"),
    { imagePath: "hh-1/r1/a.png" },
  );
  assert.ok(hasEq(found.calls, "menu_recipes", "household_id", "hh-1"));
  assert.ok(hasEq(found.calls, "menu_recipes", "id", "r1"));

  const missing = createFakeClient({ table: { data: null, error: null } });
  assert.strictEqual(
    await createSupabaseMenuApiDb(missing.client).getRecipeImagePath("hh-1", "r1"),
    null,
  );
});

Deno.test("updateRecipeImagePath - conditional on the expected path and household", async () => {
  const fromNull = createFakeClient({ table: { data: [{ id: "r1" }], error: null } });
  assert.strictEqual(
    await createSupabaseMenuApiDb(fromNull.client).updateRecipeImagePath("hh-1", "r1", null, "p"),
    true,
  );
  assert.ok(hasEq(fromNull.calls, "menu_recipes", "household_id", "hh-1"));
  assert.ok(
    fromNull.calls.some(
      (c) => c.method === "is" && c.args[0] === "image_path" && c.args[1] === null,
    ),
  );

  const fromOld = createFakeClient({ table: { data: [], error: null } });
  assert.strictEqual(
    await createSupabaseMenuApiDb(fromOld.client).updateRecipeImagePath("hh-1", "r1", "old", null),
    false,
  );
  assert.ok(hasEq(fromOld.calls, "menu_recipes", "image_path", "old"));
  assert.ok(
    fromOld.calls.some(
      (c) => c.method === "update" && (c.args[0] as Record<string, unknown>).image_path === null,
    ),
  );
});

Deno.test("uploadRecipeImage / removeRecipeImages - menu-images bucket, no upsert", async () => {
  const { client, calls } = createFakeClient();
  const db = createSupabaseMenuApiDb(client);
  await db.uploadRecipeImage("hh-1/r1/a.png", new Uint8Array([1]), "image/png");
  const upload = calls.find((c) => c.method === "upload");
  assert.strictEqual(upload?.table, "storage:menu-images");
  assert.deepStrictEqual(upload?.args[2], { contentType: "image/png", upsert: false });

  await db.removeRecipeImages(["hh-1/r1/a.png"]);
  assert.deepStrictEqual(calls.find((c) => c.method === "remove")?.args, [["hh-1/r1/a.png"]]);

  const failing = createFakeClient({ storage: { data: null, error: { message: "denied" } } });
  await assert.rejects(
    createSupabaseMenuApiDb(failing.client).uploadRecipeImage(
      "p",
      new Uint8Array([1]),
      "image/png",
    ),
  );
  // 削除失敗は throw しない（日次の掃除で回収する）
  await createSupabaseMenuApiDb(failing.client).removeRecipeImages(["p"]);
});
