/**
 * useStats.ts のフック層（Supabase 取得 → 集計関数への受け渡し）のテスト。
 * 集計ロジック本体（src/types/stats.ts）は useStats.test.ts で検証済みのため、
 * ここでは「どのテーブルをどう取得し、未認証・エラー・空データをどう扱うか」と
 * 「取得結果の突き合わせ（名前・カテゴリの解決）」に絞って検証する。
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createElement, type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import i18n from "@/lib/i18n";

interface SupabaseResponse {
  data: unknown;
  error: unknown;
}

interface Call {
  method: string;
  args: unknown[];
}

type Resolver = (table: string, calls: Call[]) => SupabaseResponse;

const EMPTY: SupabaseResponse = { data: [], error: null };

let callLog: Array<{ table: string } & Call> = [];
let resolver: Resolver = () => EMPTY;
let user: { id: string } | null = { id: "user-1" };

const hasCall = (calls: Call[], method: string, ...args: unknown[]) =>
  calls.some(
    (c) =>
      c.method === method && args.every((a, i) => JSON.stringify(c.args[i]) === JSON.stringify(a)),
  );

// テーブルとチェーン呼び出しの内容から、解決時点でレスポンスを決める。
// items テーブルは useItems / useItemsForExport / 廃棄アイテム取得で select 列が異なるため、
// 呼び出し内容で振り分けられるようにしている。
const makeBuilder = (table: string) => {
  const calls: Call[] = [];
  const builder: Record<string, unknown> = {};
  const chain =
    (method: string) =>
    (...args: unknown[]) => {
      calls.push({ method, args });
      callLog.push({ table, method, args });
      return builder;
    };
  const resolve = () => resolver(table, calls);
  Object.assign(builder, {
    select: chain("select"),
    eq: chain("eq"),
    is: chain("is"),
    not: chain("not"),
    or: chain("or"),
    order: chain("order"),
    range: chain("range"),
    single: () => Promise.resolve(resolve()),
    maybeSingle: () => Promise.resolve(resolve()),
    then: (onFulfilled: (v: SupabaseResponse) => unknown, onRejected?: (e: unknown) => unknown) =>
      Promise.resolve(resolve()).then(onFulfilled, onRejected),
  });
  return builder;
};

const fromMock = mock((table: string) => makeBuilder(table));
const getUserMock = mock(() => Promise.resolve({ data: { user }, error: null }));

mock.module("@/lib/supabase", () => ({
  supabase: { from: fromMock, auth: { getUser: getUserMock } },
}));

const {
  useBudgetStatus,
  useCategoryStats,
  useCategoryValueStats,
  useConsumptionSpeedRanking,
  useExpiryDistribution,
  useForecastAlerts,
  useMonthlyConsumption,
  useMonthlySpending,
  useStorePriceComparisons,
  useWasteStats,
  useWasteStreak,
} = await import("@/hooks/useStats");

const makeWrapper = () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) =>
    createElement(
      I18nextProvider,
      { i18n },
      createElement(QueryClientProvider, { client: queryClient }, children),
    );
};

const pad = (n: number) => String(n).padStart(2, "0");
const now = new Date();
const thisMonthDate = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
const thisMonthLabel = `${now.getFullYear()}/${pad(now.getMonth() + 1)}`;
const daysAgoIso = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();

const isWasteQuery = (calls: Call[]) => hasCall(calls, "eq", "deletion_reason", "expired_waste");

beforeEach(() => {
  callLog = [];
  resolver = () => EMPTY;
  user = { id: "user-1" };
  fromMock.mockClear();
  getUserMock.mockClear();
});

describe("useWasteStreak", () => {
  test("waste_streaks の current_streak_weeks を返す", async () => {
    resolver = (table) =>
      table === "waste_streaks"
        ? {
            data: {
              current_streak_weeks: 3,
              last_evaluated_week: new Date(Date.now() - 8 * 86_400_000).toISOString().slice(0, 10),
            },
            error: null,
          }
        : EMPTY;

    const { result } = renderHook(() => useWasteStreak(), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBe(3);
    expect(callLog).toContainEqual({
      table: "waste_streaks",
      method: "select",
      args: ["current_streak_weeks, last_evaluated_week"],
    });
  });

  test("評価が止まっている記録は 0 とする (#1563)", async () => {
    resolver = (table) =>
      table === "waste_streaks"
        ? { data: { current_streak_weeks: 5, last_evaluated_week: "2026-01-05" }, error: null }
        : EMPTY;

    const { result } = renderHook(() => useWasteStreak(), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBe(0);
  });

  test("行がまだ無い（未評価ユーザー）ときは 0 を返す", async () => {
    resolver = (table) => (table === "waste_streaks" ? { data: null, error: null } : EMPTY);

    const { result } = renderHook(() => useWasteStreak(), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBe(0);
  });

  test("Supabase エラーはエラーとして扱う", async () => {
    resolver = () => ({ data: null, error: { message: "boom" } });

    const { result } = renderHook(() => useWasteStreak(), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("boom");
  });

  test("未認証ならクエリを投げずにエラーにする", async () => {
    user = null;

    const { result } = renderHook(() => useWasteStreak(), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("Not authenticated");
    expect(fromMock).not.toHaveBeenCalled();
  });
});

describe("useMonthlySpending", () => {
  test("当月に購入したロットの 単価 × 購入数 を合計する", async () => {
    resolver = (table) =>
      table === "item_lots"
        ? {
            data: [
              { unit_price: 100, purchased_units: 2, purchase_date: thisMonthDate },
              { unit_price: 50, purchased_units: 1, purchase_date: thisMonthDate },
              // 単価・購入日が未設定のロットは集計から除外される
              { unit_price: null, purchased_units: 5, purchase_date: thisMonthDate },
              { unit_price: 999, purchased_units: 1, purchase_date: null },
            ],
            error: null,
          }
        : EMPTY;

    const { result } = renderHook(() => useMonthlySpending(1), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.isError).toBe(false);
    expect(result.current.data).toEqual([{ month: thisMonthLabel, total: 250 }]);
    // #652: 行数上限で切り捨てないよう id 順でページングしている
    expect(callLog).toContainEqual({
      table: "item_lots",
      method: "order",
      args: ["id", { ascending: true }],
    });
    expect(callLog.some((c) => c.table === "item_lots" && c.method === "range")).toBe(true);
  });

  test("取得に失敗したら isError になり、集計は 0 円の月だけを返す", async () => {
    resolver = (table) =>
      table === "item_lots" ? { data: null, error: { message: "lots failed" } } : EMPTY;

    const { result } = renderHook(() => useMonthlySpending(2), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toHaveLength(2);
    expect(result.current.data.every((m) => m.total === 0)).toBe(true);
  });
});

describe("裏での再取得の失敗", () => {
  test("読み込み済みなら isError にせず、集計を出し続ける", async () => {
    resolver = (table) =>
      table === "item_lots"
        ? {
            data: [{ unit_price: 800, purchased_units: 1, purchase_date: thisMonthDate }],
            error: null,
          }
        : EMPTY;
    const { result } = renderHook(() => useMonthlySpending(1), { wrapper: makeWrapper() });
    await waitFor(() => expect(result.current.data[0]?.total).toBe(800));

    resolver = () => ({ data: null, error: { message: "network" } });
    const refetched = await result.current.refetch();

    expect(refetched.isError).toBe(true);
    expect(result.current.isError).toBe(false);
    expect(result.current.data[0]?.total).toBe(800);
  });
});

describe("useBudgetStatus", () => {
  test("予算が未設定なら status は null（バナー非表示の合図）", async () => {
    resolver = (table) => (table === "user_settings" ? { data: null, error: null } : EMPTY);

    const { result } = renderHook(() => useBudgetStatus(), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.isError).toBe(false);
    expect(result.current.status).toBeNull();
  });

  test("当月の支出を月次予算と比較する", async () => {
    resolver = (table) => {
      if (table === "user_settings") {
        return { data: { user_id: "user-1", monthly_budget: 1000 }, error: null };
      }
      if (table === "item_lots") {
        return {
          data: [{ unit_price: 800, purchased_units: 1, purchase_date: thisMonthDate }],
          error: null,
        };
      }
      return EMPTY;
    };

    const { result } = renderHook(() => useBudgetStatus(), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.status).not.toBeNull());
    expect(result.current.status?.monthlyBudget).toBe(1000);
    expect(result.current.status?.currentSpend).toBe(800);
    expect(result.current.status?.percentUsed).toBe(80);
    expect(callLog).toContainEqual({
      table: "user_settings",
      method: "eq",
      args: ["user_id", "user-1"],
    });
  });

  test("支出の取得エラーは予算未設定と区別して isError にする（#1077）", async () => {
    resolver = (table) => {
      if (table === "user_settings") {
        return { data: { user_id: "user-1", monthly_budget: 1000 }, error: null };
      }
      if (table === "item_lots") return { data: null, error: { message: "lots failed" } };
      return EMPTY;
    };

    const { result } = renderHook(() => useBudgetStatus(), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.isError).toBe(true));
  });

  test("refetch で設定と支出の両方を取り直す", async () => {
    resolver = (table) =>
      table === "user_settings"
        ? { data: { user_id: "user-1", monthly_budget: 1000 }, error: null }
        : EMPTY;

    const { result } = renderHook(() => useBudgetStatus(), { wrapper: makeWrapper() });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const countFor = (table: string) => fromMock.mock.calls.filter(([t]) => t === table).length;
    const settingsBefore = countFor("user_settings");
    const lotsBefore = countFor("item_lots");

    result.current.refetch();

    await waitFor(() => {
      expect(countFor("user_settings")).toBeGreaterThan(settingsBefore);
      expect(countFor("item_lots")).toBeGreaterThan(lotsBefore);
    });
  });
});

describe("useCategoryStats", () => {
  test("アイテムをカテゴリ別に数え、カテゴリ名を解決する", async () => {
    resolver = (table) => {
      if (table === "items") {
        return {
          data: [
            { id: "i1", category_id: "cat-1", units: 1 },
            { id: "i2", category_id: "cat-1", units: 2 },
            { id: "i3", category_id: null, units: 1 },
          ],
          error: null,
        };
      }
      if (table === "categories") return { data: [{ id: "cat-1", name: "食品" }], error: null };
      return EMPTY;
    };

    const { result } = renderHook(() => useCategoryStats(), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.stats.length).toBeGreaterThan(0));
    expect(result.current.isError).toBe(false);
    expect(result.current.stats).toContainEqual({ categoryId: "cat-1", name: "食品", count: 2 });
    expect(result.current.stats.find((s) => s.categoryId === null)?.count).toBe(1);
  });

  test("カテゴリの取得に失敗したら isError になる", async () => {
    resolver = (table) =>
      table === "categories" ? { data: null, error: { message: "categories failed" } } : EMPTY;

    const { result } = renderHook(() => useCategoryStats(), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});

describe("useCategoryValueStats", () => {
  test("ロットの単価をアイテムのカテゴリへ振り分けて合計する", async () => {
    resolver = (table) => {
      if (table === "items") {
        return {
          data: [
            { id: "i1", category_id: "cat-1", content_amount: 1 },
            { id: "i2", category_id: "cat-2", content_amount: 1 },
          ],
          error: null,
        };
      }
      if (table === "categories") {
        return {
          data: [
            { id: "cat-1", name: "食品" },
            { id: "cat-2", name: "日用品" },
          ],
          error: null,
        };
      }
      if (table === "item_lots") {
        return {
          data: [
            { item_id: "i1", units: 2, opened_remaining: null, unit_price: 100 },
            { item_id: "i2", units: 1, opened_remaining: null, unit_price: 300 },
            // 単価未設定は除外、存在しないアイテムのロットも除外
            { item_id: "i1", units: 5, opened_remaining: null, unit_price: null },
            { item_id: "ghost", units: 1, opened_remaining: null, unit_price: 9999 },
          ],
          error: null,
        };
      }
      return EMPTY;
    };

    const { result } = renderHook(() => useCategoryValueStats(), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.stats).toHaveLength(2));
    expect(result.current.stats).toEqual([
      { categoryId: "cat-2", name: "日用品", value: 300 },
      { categoryId: "cat-1", name: "食品", value: 200 },
    ]);
  });

  test("ロットの取得に失敗したら isError になる", async () => {
    resolver = (table) =>
      table === "item_lots" ? { data: null, error: { message: "lots failed" } } : EMPTY;

    const { result } = renderHook(() => useCategoryValueStats(), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});

describe("useExpiryDistribution", () => {
  test("在庫のあるアイテムだけを期限状態別に数える", async () => {
    resolver = (table) =>
      table === "items"
        ? {
            data: [
              { id: "i1", units: 1, expiry_date: null },
              { id: "i2", units: 0, expiry_date: null },
            ],
            error: null,
          }
        : EMPTY;

    const { result } = renderHook(() => useExpiryDistribution(), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.distribution.length).toBeGreaterThan(0));
    expect(result.current.distribution).toEqual([{ status: "unknown", count: 1 }]);
  });

  test("カテゴリを日用品へ切り替えたアイテムの古い期限は、期限切れに数えない (#1467)", async () => {
    resolver = (table) => {
      if (table === "items")
        return {
          data: [{ id: "i1", units: 1, expiry_date: "2020-01-01", category_id: "goods" }],
          error: null,
        };
      if (table === "categories")
        return { data: [{ id: "goods", name: "日用品", kind: "daily_goods" }], error: null };
      return EMPTY;
    };

    const { result } = renderHook(() => useExpiryDistribution(), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.distribution).toEqual([{ status: "unknown", count: 1 }]);
  });
});

describe("useMonthlyConsumption", () => {
  test("消費ログを取得して月次集計に渡す（指定月数ぶんの行を返す）", async () => {
    resolver = (table) =>
      table === "consumption_logs"
        ? {
            data: [
              { item_id: "i1", delta_amount: 2, delta_unit: "個", occurred_at: daysAgoIso(0) },
            ],
            error: null,
          }
        : EMPTY;

    const { result } = renderHook(() => useMonthlyConsumption(3), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.data).toHaveLength(3);
    expect(result.current.data.at(-1)?.month).toBe(thisMonthLabel);
    expect(fromMock).toHaveBeenCalledWith("consumption_logs");
  });
});

describe("useConsumptionSpeedRanking", () => {
  test("アイテム名と単位を突き合わせ、名前が見つからなければ ? にする", async () => {
    resolver = (table) => {
      if (table === "consumption_logs") {
        return {
          data: [
            { item_id: "i1", delta_amount: 10, delta_unit: "個", occurred_at: daysAgoIso(1) },
            { item_id: "i2", delta_amount: 5, delta_unit: "本", occurred_at: daysAgoIso(1) },
          ],
          error: null,
        };
      }
      if (table === "items") {
        return {
          data: [
            { id: "i1", name: "牛乳", content_unit: "個" },
            { id: "i2", name: "", content_unit: "本" },
          ],
          error: null,
        };
      }
      return EMPTY;
    };

    const { result } = renderHook(() => useConsumptionSpeedRanking(10), {
      wrapper: makeWrapper(),
    });

    await waitFor(() => expect(result.current.ranking).toHaveLength(2));
    expect(result.current.ranking[0]).toMatchObject({
      itemId: "i1",
      name: "牛乳",
      unit: "個",
      dailyRate: 1,
      logCount: 1,
      trend: "insufficient-data",
    });
    // 空文字の名前はそのまま使い、マップに無い場合だけ "?" にする
    expect(result.current.ranking[1]).toMatchObject({ itemId: "i2", name: "" });
  });

  test("アイテム一覧に無いアイテムのログはランキングに出さない", async () => {
    resolver = (table) =>
      table === "consumption_logs"
        ? {
            data: [
              { item_id: "gone", delta_amount: 10, delta_unit: "個", occurred_at: daysAgoIso(1) },
            ],
            error: null,
          }
        : EMPTY;

    const { result } = renderHook(() => useConsumptionSpeedRanking(), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.ranking).toEqual([]);
  });

  test("消費ログの取得に失敗したら isError になる", async () => {
    resolver = (table) =>
      table === "consumption_logs" ? { data: null, error: { message: "logs failed" } } : EMPTY;

    const { result } = renderHook(() => useConsumptionSpeedRanking(), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});

describe("useForecastAlerts", () => {
  test("enabled: false なら消費ログを取得しない", async () => {
    const { result } = renderHook(() => useForecastAlerts([], 7, { enabled: false }), {
      wrapper: makeWrapper(),
    });

    // 取得しないので alerts は空のまま、Supabase へも問い合わせない
    await new Promise((r) => setTimeout(r, 0));
    expect(result.current.alerts).toEqual([]);
    expect(fromMock).not.toHaveBeenCalled();
  });

  test("渡されたアイテムと消費ログから予測アラートを組み立てる", async () => {
    resolver = (table) =>
      table === "consumption_logs"
        ? {
            data: Array.from({ length: 5 }, (_, i) => ({
              item_id: "i1",
              delta_amount: 1,
              delta_unit: "個",
              occurred_at: daysAgoIso(i + 1),
            })),
            error: null,
          }
        : EMPTY;
    const items = [
      { id: "i1", units: 1, content_amount: 1, content_unit: "個", opened_remaining: null },
    ];

    const { result } = renderHook(() => useForecastAlerts(items, 30), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.alerts.length).toBeGreaterThan(0));
    expect(result.current.alerts[0]?.itemId).toBe("i1");
  });
});

describe("useStorePriceComparisons", () => {
  test("2 店舗以上の単価があるアイテムを、アイテム名つきで安い順に返す", async () => {
    resolver = (table, calls) => {
      if (table === "item_lots") {
        return {
          data: [
            {
              item_id: "i1",
              store_name: "A店",
              unit_price: 200,
              purchase_date: "2026-11-01",
              created_at: "2026-11-01T00:00:00Z",
            },
            {
              item_id: "i1",
              store_name: "B店",
              unit_price: 150,
              purchase_date: "2026-11-02",
              created_at: "2026-11-02T00:00:00Z",
            },
            // 1 店舗しか無いアイテムは比較対象外
            {
              item_id: "i2",
              store_name: "A店",
              unit_price: 100,
              purchase_date: null,
              created_at: "2026-11-03T00:00:00Z",
            },
          ],
          error: null,
        };
      }
      if (
        table === "items" &&
        hasCall(calls, "select", "id, name, category_id, notes, content_unit, content_amount")
      ) {
        return { data: [{ id: "i1", name: "卵" }], error: null };
      }
      return EMPTY;
    };

    const { result } = renderHook(() => useStorePriceComparisons(), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.data).toHaveLength(1));
    expect(result.current.data[0]?.itemName).toBe("卵");
    expect(result.current.data[0]?.stores.map((s) => s.storeName)).toEqual(["B店", "A店"]);
    // 店舗名・単価が未設定のロットはクエリ側で除外している
    expect(callLog).toContainEqual({
      table: "item_lots",
      method: "not",
      args: ["store_name", "is", null],
    });
    expect(callLog).toContainEqual({
      table: "item_lots",
      method: "not",
      args: ["unit_price", "is", null],
    });
  });

  test("ロットの取得に失敗したら isError になる", async () => {
    resolver = (table) =>
      table === "item_lots" ? { data: null, error: { message: "lots failed" } } : EMPTY;

    const { result } = renderHook(() => useStorePriceComparisons(), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});

describe("useWasteStats", () => {
  test("廃棄理由でソフトデリートされたアイテムだけを取得して月次に集計する", async () => {
    resolver = (table, calls) => {
      if (table === "items" && isWasteQuery(calls)) {
        return {
          data: [
            {
              id: "w1",
              category_id: "cat-1",
              content_amount: 1,
              deleted_at: daysAgoIso(0),
            },
          ],
          error: null,
        };
      }
      if (table === "categories") return { data: [{ id: "cat-1", name: "食品" }], error: null };
      if (table === "item_lots") {
        return {
          data: [{ item_id: "w1", units: 1, opened_remaining: null, unit_price: 120 }],
          error: null,
        };
      }
      return EMPTY;
    };

    const { result } = renderHook(() => useWasteStats(1), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.data[0]?.total).toBe(1));
    expect(result.current.data[0]?.month).toBe(thisMonthLabel);
    expect(result.current.data[0]?.estimatedValue).toBe(120);
    expect(callLog).toContainEqual({
      table: "items",
      method: "not",
      args: ["deleted_at", "is", null],
    });
  });

  test("廃棄アイテムの取得に失敗したら isError になる", async () => {
    resolver = (table, calls) =>
      table === "items" && isWasteQuery(calls)
        ? { data: null, error: { message: "waste failed" } }
        : EMPTY;

    const { result } = renderHook(() => useWasteStats(), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.isError).toBe(true));
  });

  test("未認証なら isError になる", async () => {
    user = null;

    const { result } = renderHook(() => useWasteStats(), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});
