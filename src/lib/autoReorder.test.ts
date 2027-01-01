import { beforeEach, describe, expect, mock, test } from "bun:test";

interface SupabaseResponse {
  data: unknown;
  error: unknown;
}

let callLog: Array<{ table: string; method: string; args: unknown[] }> = [];
const responseQueues: Record<string, SupabaseResponse[]> = {};

const defaultResponse: SupabaseResponse = { data: null, error: null };

const makeBuilder = (table: string, response: SupabaseResponse) => {
  const builder: Record<string, unknown> = {};
  const chainMethod =
    (method: string) =>
    (...args: unknown[]) => {
      callLog.push({ table, method, args });
      return builder;
    };

  Object.assign(builder, {
    select: chainMethod("select"),
    eq: chainMethod("eq"),
    order: chainMethod("order"),
    limit: chainMethod("limit"),
    gt: chainMethod("gt"),
    insert: chainMethod("insert"),
    delete: chainMethod("delete"),
    update: chainMethod("update"),
    maybeSingle: () => {
      callLog.push({ table, method: "maybeSingle", args: [] });
      return Promise.resolve(response);
    },
    single: () => {
      callLog.push({ table, method: "single", args: [] });
      return Promise.resolve(response);
    },
    then: (resolve: (v: SupabaseResponse) => void, reject?: (e: unknown) => void) =>
      Promise.resolve(response).then(resolve, reject),
  });
  return builder;
};

const fromMock = mock((table: string) => {
  const queue = responseQueues[table];
  const response = queue && queue.length > 0 ? queue.shift()! : defaultResponse;
  return makeBuilder(table, response);
});

mock.module("@/lib/supabase", () => ({
  supabase: { from: fromMock },
}));

const { maybeAutoReorder, undoAutoReorder } = await import("@/lib/autoReorder");

const baseItem = {
  id: "item-1",
  user_id: "user-1",
  name: "牛乳",
  units: 0,
  auto_reorder: true,
  reorder_threshold: null as number | null,
};

beforeEach(() => {
  callLog = [];
  for (const key of Object.keys(responseQueues)) delete responseQueues[key];
});

describe("maybeAutoReorder", () => {
  test("auto_reorder が false のときは何もしない", async () => {
    responseQueues.items = [{ data: { ...baseItem, auto_reorder: false }, error: null }];

    const result = await maybeAutoReorder("item-1");

    expect(result).toBeNull();
    expect(callLog.some((c) => c.table === "shopping_list_items")).toBe(false);
  });

  test("units が threshold より大きいときは追加しない", async () => {
    responseQueues.items = [{ data: { ...baseItem, units: 5, reorder_threshold: 2 }, error: null }];

    const result = await maybeAutoReorder("item-1");

    expect(result).toBeNull();
    expect(callLog.some((c) => c.table === "shopping_list_items")).toBe(false);
  });

  test("reorder_threshold が null のときは units<=0 で追加する（重複なし）", async () => {
    responseQueues.items = [
      { data: { ...baseItem, units: 0, reorder_threshold: null }, error: null },
    ];
    responseQueues.shopping_list_items = [
      { data: [], error: null }, // duplicate lookup: no planned rows
      { data: { id: "shopping-new", updated_at: "2026-01-02T00:00:00Z" }, error: null }, // insert
    ];

    const result = await maybeAutoReorder("item-1");

    expect(result).not.toBeNull();
    const insertCall = callLog.find(
      (c) => c.table === "shopping_list_items" && c.method === "insert",
    );
    expect(insertCall?.args[0]).toMatchObject({
      user_id: "user-1",
      name: "牛乳",
      desired_units: 1,
      linked_item_id: "item-1",
      auto_added: true,
    });
  });

  test("units が threshold ちょうどのときも追加する", async () => {
    responseQueues.items = [{ data: { ...baseItem, units: 2, reorder_threshold: 2 }, error: null }];
    responseQueues.shopping_list_items = [
      { data: [], error: null },
      { data: { id: "shopping-new", updated_at: "2026-01-02T00:00:00Z" }, error: null },
    ];

    const result = await maybeAutoReorder("item-1");

    expect(result).not.toBeNull();
  });

  // #829: 自由入力済みの同名 planned 行がある状態で自動追加が発火すると、
  // 直接 insert していたため別行として二重に表示されていた。手動追加
  // （upsertShoppingItem）と同じ findDuplicatePlannedItem 基準で統合する。
  test("同名の手動追加 planned 行が既にある場合は insert せず desired_units を統合する (#829)", async () => {
    responseQueues.items = [{ data: { ...baseItem, units: 0 }, error: null }];
    responseQueues.shopping_list_items = [
      {
        data: [
          {
            id: "shopping-1",
            user_id: "user-1",
            name: "牛乳",
            desired_units: 1,
            note: null,
            linked_item_id: null,
            auto_added: false,
            status: "planned",
            purchased_at: null,
            created_item_id: null,
            created_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:00Z",
          },
        ],
        error: null,
      },
      { data: { id: "shopping-1", desired_units: 2 }, error: null }, // update
    ];

    const result = await maybeAutoReorder("item-1");

    expect(result).not.toBeNull();
    expect(callLog.some((c) => c.table === "shopping_list_items" && c.method === "insert")).toBe(
      false,
    );
    const updateCall = callLog.find(
      (c) => c.table === "shopping_list_items" && c.method === "update",
    );
    expect(updateCall?.args[0]).toMatchObject({
      desired_units: 2,
      linked_item_id: "item-1",
      auto_added: true,
    });
  });

  test("同一 linked_item_id の planned 行が既にある場合も統合する", async () => {
    responseQueues.items = [{ data: { ...baseItem, units: 0 }, error: null }];
    responseQueues.shopping_list_items = [
      {
        data: [
          {
            id: "shopping-1",
            user_id: "user-1",
            name: "牛乳(1L)",
            desired_units: 3,
            note: null,
            linked_item_id: "item-1",
            auto_added: false,
            status: "planned",
            purchased_at: null,
            created_item_id: null,
            created_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:00Z",
          },
        ],
        error: null,
      },
      { data: { id: "shopping-1", desired_units: 4 }, error: null },
    ];

    const result = await maybeAutoReorder("item-1");

    expect(result).not.toBeNull();
    expect(callLog.some((c) => c.table === "shopping_list_items" && c.method === "insert")).toBe(
      false,
    );
  });

  test("自動追加済みの行には、消費を繰り返しても加算しない (#1459)", async () => {
    responseQueues.items = [{ data: { ...baseItem, units: 0 }, error: null }];
    responseQueues.shopping_list_items = [
      {
        data: [
          {
            id: "shopping-1",
            user_id: "user-1",
            name: "牛乳(1L)",
            desired_units: 3,
            note: null,
            linked_item_id: "item-1",
            auto_added: true,
            status: "planned",
            purchased_at: null,
            created_item_id: null,
            created_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:00Z",
          },
        ],
        error: null,
      },
    ];

    const result = await maybeAutoReorder("item-1");

    expect(result).toBeNull();
    expect(
      callLog.some(
        (c) => c.table === "shopping_list_items" && ["insert", "update"].includes(c.method),
      ),
    ).toBe(false);
  });

  test("select と insert の間の競合(23505)時は統合をリトライする", async () => {
    responseQueues.items = [{ data: { ...baseItem, units: 0 }, error: null }];
    responseQueues.shopping_list_items = [
      { data: [], error: null }, // first duplicate lookup: nothing yet
      { data: null, error: { code: "23505", message: "duplicate" } }, // insert races and loses
      {
        data: [
          {
            id: "shopping-1",
            user_id: "user-1",
            name: "牛乳",
            desired_units: 1,
            note: null,
            linked_item_id: "item-1",
            auto_added: false,
            status: "planned",
            purchased_at: null,
            created_item_id: null,
            created_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:00Z",
          },
        ],
        error: null,
      }, // retry lookup: the concurrent insert is now visible
      { data: { id: "shopping-1", desired_units: 2 }, error: null }, // retry merge succeeds
    ];

    const result = await maybeAutoReorder("item-1");

    expect(result).not.toBeNull();
    const calls = callLog.filter((c) => c.table === "shopping_list_items");
    expect(calls.filter((c) => c.method === "insert")).toHaveLength(1);
    expect(calls.filter((c) => c.method === "update")).toHaveLength(1);
  });

  // #952: mergeAutoReorderRow の desired_units 加算に楽観的排他制御が無く、
  // 並行マージ(例: bulkConsumeItemsが複数アイテムに対して並列発火する
  // maybeAutoReorder)がロストアップデートする問題の回帰テスト。
  const duplicateRow = (units: number) => ({
    id: "shopping-1",
    user_id: "user-1",
    name: "牛乳",
    desired_units: units,
    note: null,
    linked_item_id: "item-1",
    auto_added: false,
    status: "planned",
    purchased_at: null,
    created_item_id: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  });

  test("並行マージで desired_units が読み取り時から変わっていた場合、最新値を再取得して増分を計算し直しリトライする (#952)", async () => {
    responseQueues.items = [{ data: { ...baseItem, units: 0 }, error: null }];
    responseQueues.shopping_list_items = [
      { data: [duplicateRow(1)], error: null }, // duplicate lookup: desired_units=1
      { data: null, error: null }, // 1回目のupdate: desired_units=1条件が0件ヒット(並行マージで既に変わっていた)
      { data: duplicateRow(3), error: null }, // 再取得: 別の並行マージで既にdesired_units=3になっている
      { data: { ...duplicateRow(4) }, error: null }, // 2回目のupdate(desired_units=3基準): 成功
    ];

    const result = await maybeAutoReorder("item-1");

    expect(result).not.toBeNull();
    const updateCalls = callLog.filter(
      (c) => c.table === "shopping_list_items" && c.method === "update",
    );
    expect(updateCalls).toHaveLength(2);
    expect(updateCalls[0]?.args[0]).toMatchObject({ desired_units: 2 });
    expect(updateCalls[1]?.args[0]).toMatchObject({ desired_units: 4 });
    const eqCalls = callLog.filter(
      (c) =>
        c.table === "shopping_list_items" && c.method === "eq" && c.args[0] === "desired_units",
    );
    expect(eqCalls.map((c) => c.args[1])).toEqual([1, 3]);
  });

  test("再試行の上限を超えて競合が続く場合、非致命エラーとしてnullを返す (#952)", async () => {
    responseQueues.items = [{ data: { ...baseItem, units: 0 }, error: null }];
    responseQueues.shopping_list_items = [
      { data: [duplicateRow(1)], error: null }, // duplicate lookup
      { data: null, error: null }, // 1回目update: 失敗
      { data: duplicateRow(2), error: null }, // 再取得1
      { data: null, error: null }, // 2回目update: 失敗
      { data: duplicateRow(3), error: null }, // 再取得2
      { data: null, error: null }, // 3回目update: 失敗(上限到達)
      { data: duplicateRow(4), error: null }, // 再取得3
    ];

    const result = await maybeAutoReorder("item-1");

    expect(result).toBeNull();
  });

  test("アイテムが見つからない場合は何もしない", async () => {
    responseQueues.items = [{ data: null, error: null }];

    const result = await maybeAutoReorder("missing-item");

    expect(result).toBeNull();
    expect(callLog.some((c) => c.table === "shopping_list_items")).toBe(false);
  });

  test("エラーが発生しても例外を投げず null を返す（非致命）", async () => {
    responseQueues.items = [{ data: null, error: { message: "boom" } }];

    const result = await maybeAutoReorder("item-1");

    expect(result).toBeNull();
  });

  test("insert 失敗時も例外を投げず null を返す", async () => {
    responseQueues.items = [{ data: { ...baseItem, units: 0 }, error: null }];
    responseQueues.shopping_list_items = [
      { data: [], error: null }, // duplicate lookup: none
      { data: null, error: { message: "insert failed" } }, // insert fails
    ];

    const result = await maybeAutoReorder("item-1");

    expect(result).toBeNull();
  });
});

// 消費ペース予測に基づく自動追加 (#853)。個数はしきい値を超えている
// （threshold=null→0、units=10 なので thresholdDue=false）状態でのみ、
// reorder_lead_days の判定が意味を持つ。
describe("maybeAutoReorder — 消費ペース予測ベースの自動追加 (#853)", () => {
  const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString();
  const paceItem = {
    ...baseItem,
    units: 10,
    reorder_threshold: null,
    content_amount: 1,
    content_unit: "個",
    opened_remaining: null,
  };

  test("reorder_lead_days が未設定なら、消費ペースが速くても追加しない", async () => {
    responseQueues.items = [{ data: { ...paceItem, reorder_lead_days: null }, error: null }];

    const result = await maybeAutoReorder("item-1");

    expect(result).toBeNull();
    expect(callLog.some((c) => c.table === "consumption_logs")).toBe(false);
  });

  test("予測残日数が reorder_lead_days 以下なら、個数がしきい値を超えていても追加する", async () => {
    responseQueues.items = [{ data: { ...paceItem, reorder_lead_days: 5 }, error: null }];
    responseQueues.consumption_logs = [
      {
        data: [
          { delta_amount: 30, delta_unit: "個", occurred_at: daysAgo(3) },
          { delta_amount: 30, delta_unit: "個", occurred_at: daysAgo(10) },
        ],
        error: null,
      },
    ];
    responseQueues.shopping_list_items = [
      { data: [], error: null },
      { data: { id: "shopping-new", updated_at: "2026-01-02T00:00:00Z" }, error: null },
    ];

    const result = await maybeAutoReorder("item-1");

    expect(result).not.toBeNull();
    expect(callLog.some((c) => c.table === "consumption_logs")).toBe(true);
    expect(callLog.some((c) => c.table === "shopping_list_items" && c.method === "insert")).toBe(
      true,
    );
  });

  test("予測残日数が reorder_lead_days を超える場合は追加しない", async () => {
    responseQueues.items = [{ data: { ...paceItem, reorder_lead_days: 5 }, error: null }];
    responseQueues.consumption_logs = [
      {
        data: [
          { delta_amount: 15, delta_unit: "個", occurred_at: daysAgo(3) },
          { delta_amount: 15, delta_unit: "個", occurred_at: daysAgo(10) },
        ],
        error: null,
      },
    ];

    const result = await maybeAutoReorder("item-1");

    expect(result).toBeNull();
    expect(callLog.some((c) => c.table === "shopping_list_items")).toBe(false);
  });

  test("consumption_logs の取得に失敗しても例外を投げず null を返す（非致命）", async () => {
    responseQueues.items = [{ data: { ...paceItem, reorder_lead_days: 5 }, error: null }];
    responseQueues.consumption_logs = [{ data: null, error: { message: "boom" } }];

    const result = await maybeAutoReorder("item-1");

    expect(result).toBeNull();
  });
});

describe("undoAutoReorder (#1470)", () => {
  const at = "2026-01-02T00:00:00Z";
  const shoppingCalls = () => callLog.filter((c) => c.table === "shopping_list_items");
  const matched = () =>
    shoppingCalls()
      .filter((c) => c.method === "eq")
      .map((c) => c.args);

  test("新しく追加した行は、その後に変更されていなければ削除する", async () => {
    responseQueues.items = [{ data: baseItem, error: null }];
    responseQueues.shopping_list_items = [
      { data: [], error: null },
      { data: { id: "shopping-new", updated_at: at }, error: null },
    ];
    const change = await maybeAutoReorder("item-1");
    expect(change).toEqual({ rowId: "shopping-new", updatedAt: at, previous: null });

    callLog = [];
    await undoAutoReorder("item-1", change);

    expect(shoppingCalls().some((c) => c.method === "delete")).toBe(true);
    expect(matched()).toEqual([
      ["id", "shopping-new"],
      ["status", "planned"],
      ["updated_at", at],
    ]);
  });

  test("手動の行に加算していたら、加算前の値に戻す", async () => {
    const manual = { id: "shopping-1", name: "牛乳", desired_units: 2, linked_item_id: null };
    responseQueues.items = [{ data: baseItem, error: null }];
    responseQueues.shopping_list_items = [
      { data: [{ ...manual, auto_added: false, status: "planned" }], error: null },
      { data: { ...manual, desired_units: 3, updated_at: at }, error: null },
    ];
    const change = await maybeAutoReorder("item-1");

    callLog = [];
    await undoAutoReorder("item-1", change);

    expect(shoppingCalls().some((c) => c.method === "delete")).toBe(false);
    expect(shoppingCalls().find((c) => c.method === "update")?.args[0]).toEqual({
      desired_units: 2,
      linked_item_id: null,
      auto_added: false,
    });
    expect(matched()).toContainEqual(["updated_at", at]);
  });

  test("自動追加のあとにさらに消費していたら、行を残す", async () => {
    responseQueues.consumption_logs = [{ data: [{ id: "log-2" }], error: null }];

    await undoAutoReorder("item-1", { rowId: "shopping-1", updatedAt: at, previous: null });

    expect(callLog.find((c) => c.method === "gt")?.args).toEqual(["occurred_at", at]);
    expect(shoppingCalls()).toHaveLength(0);
  });

  test("自動追加していなければ何もせず、失敗しても例外を投げない", async () => {
    await undoAutoReorder("item-1", null);
    expect(callLog).toHaveLength(0);

    responseQueues.shopping_list_items = [{ data: null, error: { message: "boom" } }];
    await undoAutoReorder("item-1", { rowId: "shopping-1", updatedAt: at, previous: null });
    expect(shoppingCalls().some((c) => c.method === "delete")).toBe(true);
  });
});
