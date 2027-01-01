import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import * as useConsumeItemModule from "@/hooks/useConsumeItem";
import * as useItemsModule from "@/hooks/useItems";
import * as useMasterDataModule from "@/hooks/useMasterData";
import * as useMealPlansModule from "@/hooks/useMealPlans";
import * as useShoppingListModule from "@/hooks/useShoppingList";
import * as useStatsModule from "@/hooks/useStats";
import * as useUserSettingsModule from "@/hooks/useUserSettings";
import i18n from "@/lib/i18n";
import { ToastContext, type ToastContextValue } from "@/lib/toast-context";
import type { Item } from "@/types/item";

import { DashboardPage } from "./_auth.index";

const stubToast: ToastContextValue = { toasts: [], toast: () => {}, dismiss: () => {} };

const makeWrapper = (children: ReactNode) => () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const rootRoute = createRootRoute({ component: () => <>{children}</> });
  const router = createRouter({ routeTree: rootRoute, history: createMemoryHistory() });
  return (
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <ToastContext.Provider value={stubToast}>
          <RouterProvider router={router} />
        </ToastContext.Provider>
      </I18nextProvider>
    </QueryClientProvider>
  );
};

const makeItem = (overrides: Partial<Item> = {}): Item => ({
  id: "item-1",
  user_id: "user-1",
  name: "テスト",
  barcode: null,
  category_id: null,
  storage_location_id: null,
  units: 1,
  content_amount: 1,
  content_unit: "個",
  opened_remaining: null,
  purchase_date: null,
  expiry_date: null,
  notes: null,
  image_path: null,
  deleted_at: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  ...overrides,
});

const renderPage = async () => {
  const Wrapper = makeWrapper(<DashboardPage />);
  let result!: ReturnType<typeof render>;
  await act(async () => {
    result = render(<Wrapper />);
  });
  return result;
};

// Match the urgentBanner summary text in English ("1 item is expired or expiring soon" or
// "N items are expired or expiring soon") or Japanese ("N件の在庫が期限切れまたは期限間近").
// Uses the common substring "expired or expiring soon" to cover both singular and plural forms.
const URGENT_BANNER_RE = /expired or expiring soon|件の在庫が期限切れ/;

describe("DashboardPage", () => {
  let itemsspy: ReturnType<typeof spyOn>;
  let categoriesspy: ReturnType<typeof spyOn>;
  let locationsspy: ReturnType<typeof spyOn>;
  let settingsspy: ReturnType<typeof spyOn>;
  let consumespy: ReturnType<typeof spyOn>;
  let forecastspy: ReturnType<typeof spyOn>;
  let mealPlansSpy: ReturnType<typeof spyOn>;
  let executeMealPlanSpy: ReturnType<typeof spyOn>;
  let upsertShoppingItemSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    itemsspy = spyOn(useItemsModule, "useItems").mockReturnValue({
      data: [],
      isLoading: false,
      error: null,
    } as ReturnType<typeof useItemsModule.useItems>);

    categoriesspy = spyOn(useMasterDataModule, "useCategories").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useCategories>);

    locationsspy = spyOn(useMasterDataModule, "useStorageLocations").mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useStorageLocations>);

    settingsspy = spyOn(useUserSettingsModule, "useUserSettings").mockReturnValue({
      data: undefined,
      isLoading: false,
    } as unknown as ReturnType<typeof useUserSettingsModule.useUserSettings>);

    consumespy = spyOn(useConsumeItemModule, "useConsumeItem").mockReturnValue({
      mutateAsync: async () => makeItem(),
      isPending: false,
    } as unknown as ReturnType<typeof useConsumeItemModule.useConsumeItem>);

    forecastspy = spyOn(useStatsModule, "useForecastAlerts").mockReturnValue({
      alerts: [],
      isLoading: false,
      isError: false,
    });

    // #1035: ダッシュボードに追加した TodayMealPlanCard が呼ぶhook群。この
    // テストスイートは献立機能自体を検証しないため、常時ローディング状態
    // （Skeletonのみ描画）に固定し、実Supabase呼び出しや追加の非同期状態
    // 更新でデバウンス/フォーカス系のタイミングアサーションに影響しないようにする。
    mealPlansSpy = spyOn(useMealPlansModule, "useMealPlans").mockReturnValue({
      slots: [],
      isLoading: true,
      error: null,
    } as unknown as ReturnType<typeof useMealPlansModule.useMealPlans>);

    executeMealPlanSpy = spyOn(useMealPlansModule, "useExecuteMealPlan").mockReturnValue({
      mutateAsync: async () => {},
    } as unknown as ReturnType<typeof useMealPlansModule.useExecuteMealPlan>);

    upsertShoppingItemSpy = spyOn(useShoppingListModule, "useUpsertShoppingItem").mockReturnValue({
      mutateAsync: async () => {},
    } as unknown as ReturnType<typeof useShoppingListModule.useUpsertShoppingItem>);
  });

  afterEach(() => {
    itemsspy.mockRestore();
    categoriesspy.mockRestore();
    locationsspy.mockRestore();
    settingsspy.mockRestore();
    consumespy.mockRestore();
    forecastspy.mockRestore();
    mealPlansSpy.mockRestore();
    executeMealPlanSpy.mockRestore();
    upsertShoppingItemSpy.mockRestore();
    cleanup();
  });

  it("期限切れアイテムがない場合に警告バナーが非表示", async () => {
    itemsspy.mockReturnValue({
      data: [makeItem({ id: "ok", expiry_date: "2099-12-31", units: 1 })],
      isLoading: false,
      error: null,
    } as ReturnType<typeof useItemsModule.useItems>);
    const { queryByText } = await renderPage();
    expect(queryByText(URGENT_BANNER_RE)).toBeNull();
  });

  it("期限切れアイテムがある場合に警告バナーが表示される", async () => {
    itemsspy.mockReturnValue({
      data: [makeItem({ id: "expired", expiry_date: "2000-01-01", units: 1 })],
      isLoading: false,
      error: null,
    } as ReturnType<typeof useItemsModule.useItems>);
    const { queryByText } = await renderPage();
    expect(queryByText(URGENT_BANNER_RE)).not.toBeNull();
  });

  it("期限切れアイテムが units=0 では警告バナーに含まれない", async () => {
    itemsspy.mockReturnValue({
      data: [makeItem({ id: "expired-empty", expiry_date: "2000-01-01", units: 0 })],
      isLoading: false,
      error: null,
    } as ReturnType<typeof useItemsModule.useItems>);
    const { queryByText } = await renderPage();
    expect(queryByText(URGENT_BANNER_RE)).toBeNull();
  });

  it("hideEmpty=off でも在庫0の期限切れは警告バナー見出し件数に含めない (#450)", async () => {
    // 使い切り在庫を表示（hideEmpty=off）にした状態で、在庫あり1件＋在庫0の1件が
    // ともに期限切れのとき、見出し件数は在庫あり(units>0)の1件のみと一致すべき。
    localStorage.setItem("dashboard.hideEmpty", "false");
    try {
      itemsspy.mockReturnValue({
        data: [
          makeItem({ id: "in-stock", expiry_date: "2000-01-01", units: 2 }),
          makeItem({ id: "empty", expiry_date: "2000-01-01", units: 0 }),
        ],
        isLoading: false,
        error: null,
      } as ReturnType<typeof useItemsModule.useItems>);
      const { getByText, queryByText } = await renderPage();
      // 在庫あり1件のみが見出しに反映され、内訳・一括追加ボタンの対象件数と一致する
      expect(getByText(/1 item is expired or expiring soon|1件の在庫が期限切れ/)).not.toBeNull();
      expect(queryByText(/2 items are expired or expiring soon|2件の在庫が期限切れ/)).toBeNull();
    } finally {
      localStorage.removeItem("dashboard.hideEmpty");
    }
  });

  it("期限フィルターを「正常」にしても期限切れ警告バナーが表示され続ける (#391)", async () => {
    itemsspy.mockReturnValue({
      data: [
        makeItem({ id: "expired", expiry_date: "2000-01-01", units: 1 }),
        makeItem({ id: "ok-item", expiry_date: "2099-12-31", units: 1 }),
      ],
      isLoading: false,
      error: null,
    } as ReturnType<typeof useItemsModule.useItems>);

    const { getByLabelText, queryByText, getAllByRole } = await renderPage();

    // フィルターパネルを開く（aria-label は i18n キー "filter" の翻訳値）
    const filterBtn = getByLabelText(/filter|絞り込み/i);
    await act(async () => {
      fireEvent.click(filterBtn);
    });

    // 期限フィルターを「正常」に変更（3番目のselect: カテゴリ/保管場所/期限/ソート）
    const selects = getAllByRole("combobox");
    await act(async () => {
      fireEvent.change(selects[2]!, { target: { value: "ok" } });
    });

    // filtered には ok アイテムのみが入るが、urgentItems は全アイテムから計算されるため
    // 期限切れアイテムがある警告バナーは引き続き表示されるべき
    expect(queryByText(URGENT_BANNER_RE)).not.toBeNull();
  });

  it.each([true, false])(
    "再取得に失敗しても、取得済みの一覧は残す (#1558, 初回の失敗=%p)",
    async (isLoadingError) => {
      itemsspy.mockReturnValue({
        data: isLoadingError ? undefined : [makeItem({ id: "cached", name: "取得済みの品" })],
        isLoading: false,
        error: new Error("Failed to fetch"),
        isError: true,
        isLoadingError,
      } as unknown as ReturnType<typeof useItemsModule.useItems>);
      const { queryByText, queryAllByText } = await renderPage();
      expect(queryByText(/^(読み込みに失敗しました|Failed to load)/) !== null).toBe(isLoadingError);
      expect(queryAllByText("取得済みの品").length > 0).toBe(!isLoadingError);
    },
  );

  it("フィルターパネルの各セレクトがlabelから参照できる (#900)", async () => {
    const { getByLabelText } = await renderPage();

    const filterBtn = getByLabelText(/filter|絞り込み/i);
    await act(async () => {
      fireEvent.click(filterBtn);
    });

    expect(getByLabelText(/filter by category|カテゴリで絞り込み/i)).toBeDefined();
    expect(getByLabelText(/filter by location|保管場所で絞り込み/i)).toBeDefined();
    expect(getByLabelText(/filter by expiry|期限で絞り込み/i)).toBeDefined();
  });

  it("hideEmpty=false のとき、期限切れ在庫0個アイテムはバナー見出しの件数にも含まれない (#450)", async () => {
    itemsspy.mockReturnValue({
      data: [
        makeItem({ id: "expired-empty", expiry_date: "2000-01-01", units: 0 }),
        makeItem({ id: "ok-item", expiry_date: "2099-12-31", units: 1 }),
      ],
      isLoading: false,
      error: null,
    } as ReturnType<typeof useItemsModule.useItems>);

    const { getByLabelText, queryByText } = await renderPage();

    // フィルターパネルを開いて「使い切り在庫を隠す」をオフにする（units=0のアイテムも表示対象に含める）
    const filterBtn = getByLabelText(/filter|絞り込み/i);
    await act(async () => {
      fireEvent.click(filterBtn);
    });
    const hideEmptyCheckbox = getByLabelText(/hide empty items|使い切り在庫を隠す/i);
    await act(async () => {
      fireEvent.click(hideEmptyCheckbox);
    });

    // アコーディオン内訳/一括追加ボタンの対象は units>0 のみなので、
    // 見出しの件数も同じ集合から算出されるべき（units=0の期限切れは含まれない）
    expect(queryByText(URGENT_BANNER_RE)).toBeNull();
  });

  it("検索で一覧を絞り込んでも棚卸しアラートは全在庫を対象にし続ける (#375)", async () => {
    const staleItem = makeItem({
      id: "stale",
      name: "棚卸し対象",
      created_at: "2020-01-01T00:00:00Z",
      last_verified_at: null,
    });
    itemsspy.mockImplementation(
      (filters = {}) =>
        ({
          data: filters.search ? [] : [staleItem],
          isLoading: false,
          error: null,
        }) as ReturnType<typeof useItemsModule.useItems>,
    );
    settingsspy.mockReturnValue({
      data: { stocktake_alert_enabled: true, stocktake_alert_days: 90 },
      isLoading: false,
    } as unknown as ReturnType<typeof useUserSettingsModule.useUserSettings>);

    const user = userEvent.setup();
    const { getByPlaceholderText, queryByText } = await renderPage();
    const banner = /needs stock verification|在庫確認が必要/;
    expect(queryByText(banner)).not.toBeNull();

    await user.type(getByPlaceholderText(/search by name|商品名・バーコードで検索/i), "missing");
    await waitFor(() => {
      const filteredCall = itemsspy.mock.calls.findLast(
        ([filters]) => filters?.search === "missing",
      );
      expect(filteredCall).toBeDefined();
    });

    expect(queryByText(banner)).not.toBeNull();
  });

  it("検索欄への入力はデバウンスされ、キー入力ごとにuseItemsを再クエリしない (#452)", async () => {
    const user = userEvent.setup();
    const { getByPlaceholderText } = await renderPage();

    const searchInput = getByPlaceholderText(/search by name|商品名・バーコードで検索/i);
    await user.type(searchInput, "milk");

    // デバウンス時間(300ms)内はuseItemsに新しいsearchがまだ渡らない
    const lastCallRightAfterTyping = itemsspy.mock.calls.at(-1)?.[0] as
      { search?: string } | undefined;
    expect(lastCallRightAfterTyping?.search).not.toBe("milk");

    // デバウンス完了後、URLに反映されuseItemsが新しいsearchで呼ばれる
    // #1035: ダッシュボードに追加した TodayMealPlanCard も同じ `useItems` mock を
    // 引数無しで呼ぶため、`.at(-1)` では取れない（呼び出し順序次第でこちらが最後に
    // なる）。目的のsearchを持つ呼び出しを`findLast`で探す（同ファイル内の他の
    // テストと同じ方式）。
    await waitFor(
      () => {
        const filteredCall = itemsspy.mock.calls.findLast(
          ([filters]) => (filters as { search?: string } | undefined)?.search === "milk",
        );
        expect(filteredCall).toBeDefined();
      },
      { timeout: 2000 },
    );
  });

  it("検索で一覧を絞り込んでも低在庫バナーは全在庫を対象にし続ける (#618)", async () => {
    const lowStockItem = makeItem({
      id: "low-stock",
      name: "低在庫商品",
      units: 0,
      minimum_stock: 2,
    } as Partial<Item>);
    itemsspy.mockImplementation(
      (filters = {}) =>
        ({
          data: filters.search ? [] : [lowStockItem],
          isLoading: false,
          error: null,
        }) as ReturnType<typeof useItemsModule.useItems>,
    );

    const user = userEvent.setup();
    const { getByPlaceholderText, queryByText } = await renderPage();
    const banner = /low on stock|最低在庫数以下/i;
    expect(queryByText(banner)).not.toBeNull();

    await user.type(getByPlaceholderText(/search by name|商品名・バーコードで検索/i), "missing");
    await waitFor(() => {
      const filteredCall = itemsspy.mock.calls.findLast(
        ([filters]) => filters?.search === "missing",
      );
      expect(filteredCall).toBeDefined();
    });

    expect(queryByText(banner)).not.toBeNull();
  });

  it("カテゴリ・保管場所で絞り込んでも期限切れ警告バナーは全在庫を対象にし続ける (#618)", async () => {
    itemsspy.mockImplementation(
      (filters = {}) =>
        ({
          data: filters.categoryId
            ? []
            : [makeItem({ id: "expired", expiry_date: "2000-01-01", units: 1 })],
          isLoading: false,
          error: null,
        }) as ReturnType<typeof useItemsModule.useItems>,
    );
    categoriesspy.mockReturnValue({
      data: [{ id: "cat-1", name: "飲料" }],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useCategories>);

    const { getByLabelText, queryByText, getAllByRole } = await renderPage();
    expect(queryByText(URGENT_BANNER_RE)).not.toBeNull();

    const filterBtn = getByLabelText(/filter|絞り込み/i);
    await act(async () => {
      fireEvent.click(filterBtn);
    });
    const selects = getAllByRole("combobox");
    await act(async () => {
      fireEvent.change(selects[0]!, { target: { value: "cat-1" } });
    });
    await waitFor(() => {
      const filteredCall = itemsspy.mock.calls.findLast(
        ([filters]) => filters?.categoryId === "cat-1",
      );
      expect(filteredCall).toBeDefined();
    });

    expect(queryByText(URGENT_BANNER_RE)).not.toBeNull();
  });

  it("検索がデバウンス確定してもフォーカスが外れない（再マウントしない） (#527)", async () => {
    const user = userEvent.setup();
    const { getByPlaceholderText } = await renderPage();

    const searchInput = getByPlaceholderText(
      /search by name|商品名・バーコードで検索/i,
    ) as HTMLInputElement;
    searchInput.focus();
    await user.type(searchInput, "milk");

    // デバウンス確定 → URL更新 → 再レンダリング後もフォーカスが保持されている
    // #1035: TodayMealPlanCard の引数無し `useItems()` 呼び出しと混在するため、
    // `.at(-1)` ではなく目的のsearchを持つ呼び出しを`findLast`で探す。
    await waitFor(
      () => {
        const filteredCall = itemsspy.mock.calls.findLast(
          ([filters]) => (filters as { search?: string } | undefined)?.search === "milk",
        );
        expect(filteredCall).toBeDefined();
      },
      { timeout: 2000 },
    );
    expect(document.activeElement).toBe(searchInput);
  });

  it("JSONバックアップの未実行が続いている場合、リマインダーバナーを表示する (#815)", async () => {
    settingsspy.mockReturnValue({
      data: {
        last_backup_export_at: null,
        created_at: "2000-01-01T00:00:00Z",
      },
      isLoading: false,
    } as unknown as ReturnType<typeof useUserSettingsModule.useUserSettings>);
    const { queryByText } = await renderPage();
    expect(queryByText(/JSON.*バックアップ|JSON backup/i)).not.toBeNull();
  });

  it("最近JSONバックアップをエクスポート済みなら、リマインダーバナーを表示しない (#815)", async () => {
    settingsspy.mockReturnValue({
      data: {
        last_backup_export_at: new Date().toISOString(),
        created_at: "2000-01-01T00:00:00Z",
      },
      isLoading: false,
    } as unknown as ReturnType<typeof useUserSettingsModule.useUserSettings>);
    const { queryByText } = await renderPage();
    expect(queryByText(/JSON.*バックアップ|JSON backup/i)).toBeNull();
  });

  it("種別タブで食料品/日用品を切り替えると一覧が絞り込まれる", async () => {
    categoriesspy.mockReturnValue({
      data: [
        { id: "cat-food", name: "食品", kind: "food" },
        { id: "cat-goods", name: "洗剤", kind: "daily_goods" },
      ],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useCategories>);
    itemsspy.mockReturnValue({
      data: [
        makeItem({ id: "milk", name: "牛乳", category_id: "cat-food" }),
        makeItem({ id: "soap", name: "食器用洗剤", category_id: "cat-goods" }),
        // カテゴリの既定より個別指定が優先される
        makeItem({ id: "wrap", name: "ラップ", category_id: "cat-food", item_type: "daily_goods" }),
        // カテゴリ未設定は食料品扱い（従来挙動の維持）
        makeItem({ id: "rice", name: "お米" }),
      ],
      isLoading: false,
      error: null,
    } as ReturnType<typeof useItemsModule.useItems>);

    const { getAllByRole, queryByText } = await renderPage();
    const [allTab, foodTab, goodsTab] = getAllByRole("tab");

    // タブの件数
    expect(allTab?.textContent).toContain("(4)");
    expect(foodTab?.textContent).toContain("(2)");
    expect(goodsTab?.textContent).toContain("(2)");

    await act(async () => {
      fireEvent.click(goodsTab!);
    });

    expect(queryByText("食器用洗剤")).not.toBeNull();
    expect(queryByText("ラップ")).not.toBeNull();
    expect(queryByText("牛乳")).toBeNull();
    expect(queryByText("お米")).toBeNull();

    await act(async () => {
      fireEvent.click(getAllByRole("tab")[1]!);
    });

    expect(queryByText("牛乳")).not.toBeNull();
    expect(queryByText("お米")).not.toBeNull();
    expect(queryByText("食器用洗剤")).toBeNull();
  });

  it("種別タブを切り替えても期限切れ警告バナーは全在庫を対象にし続ける", async () => {
    categoriesspy.mockReturnValue({
      data: [{ id: "cat-goods", name: "洗剤", kind: "daily_goods" }],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useCategories>);
    itemsspy.mockReturnValue({
      data: [
        makeItem({ id: "expired", name: "期限切れ牛乳", expiry_date: "2000-01-01" }),
        makeItem({ id: "soap", name: "洗剤", category_id: "cat-goods" }),
      ],
      isLoading: false,
      error: null,
    } as ReturnType<typeof useItemsModule.useItems>);

    const { getAllByRole, queryByText } = await renderPage();
    await act(async () => {
      fireEvent.click(getAllByRole("tab")[2]!);
    });

    expect(queryByText(URGENT_BANNER_RE)).not.toBeNull();
  });

  it("カテゴリを日用品に切り替えた既存アイテムの残存期限は、期限バナー・チップから外れる", async () => {
    categoriesspy.mockReturnValue({
      data: [{ id: "cat-goods", name: "洗剤", kind: "daily_goods" }],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useCategories>);
    itemsspy.mockReturnValue({
      data: [
        // 食料品時代に入力された expiry_date が DB に残っている日用品
        makeItem({
          id: "soap",
          name: "食器用洗剤",
          category_id: "cat-goods",
          expiry_date: "2000-01-01",
        }),
      ],
      isLoading: false,
      error: null,
    } as ReturnType<typeof useItemsModule.useItems>);

    const { queryByText, queryByRole } = await renderPage();

    expect(queryByText(URGENT_BANNER_RE)).toBeNull();
    expect(queryByRole("button", { name: /期限切れ|expired/i })).toBeNull();
    // 一覧自体には出る（在庫としては存在する）
    expect(queryByText("食器用洗剤")).not.toBeNull();
  });

  it("日用品タブでは期限フィルタ・期限順ソートが表示されない (#998)", async () => {
    categoriesspy.mockReturnValue({
      data: [{ id: "cat-goods", name: "洗剤", kind: "daily_goods" }],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useCategories>);
    itemsspy.mockReturnValue({
      data: [makeItem({ id: "soap", name: "洗剤", category_id: "cat-goods" })],
      isLoading: false,
      error: null,
    } as ReturnType<typeof useItemsModule.useItems>);

    const { getAllByRole, getByLabelText, queryByLabelText } = await renderPage();

    // 食料品/すべてタブでは期限フィルタが出る
    const filterBtn = getByLabelText(/filter|絞り込み/i);
    await act(async () => {
      fireEvent.click(filterBtn);
    });
    expect(getByLabelText(/filter by expiry|期限で絞り込み/i)).toBeDefined();
    const selectsBeforeSwitch = getAllByRole("combobox");
    expect(selectsBeforeSwitch).toHaveLength(4);

    // 日用品タブへ切り替えると期限フィルタSelect自体が消え、ソートSelectから
    // 「期限が近い順」オプションも消える
    await act(async () => {
      fireEvent.click(getAllByRole("tab")[2]!);
    });

    expect(queryByLabelText(/filter by expiry|期限で絞り込み/i)).toBeNull();
    const selectsAfterSwitch = getAllByRole("combobox");
    expect(selectsAfterSwitch).toHaveLength(3);
    const sortSelect = selectsAfterSwitch[selectsAfterSwitch.length - 1] as HTMLSelectElement;
    const sortOptionValues = Array.from(sortSelect.options).map((o) => o.value);
    expect(sortOptionValues).not.toContain("expiry_date");
    expect(sortOptionValues).toContain("created_at");
    expect(sortOptionValues).toContain("purchase_date");
  });

  it("食品タブで期限フィルタを設定した状態で日用品タブへ切り替えると、フィルタがリセットされ一覧が0件にならない (#998)", async () => {
    categoriesspy.mockReturnValue({
      data: [{ id: "cat-goods", name: "掃除用品", kind: "daily_goods" }],
      isLoading: false,
    } as unknown as ReturnType<typeof useMasterDataModule.useCategories>);
    itemsspy.mockReturnValue({
      data: [
        makeItem({ id: "expired-food", name: "期限切れ牛乳", expiry_date: "2000-01-01" }),
        makeItem({ id: "soap", name: "食器用洗剤", category_id: "cat-goods" }),
      ],
      isLoading: false,
      error: null,
    } as ReturnType<typeof useItemsModule.useItems>);

    const { getAllByRole, getByRole, queryByText } = await renderPage();

    // 「すべて」タブのまま期限切れチップで絞り込む
    const expiredChip = getByRole("button", { name: /期限切れ|expired/i, pressed: false });
    await act(async () => {
      fireEvent.click(expiredChip);
    });
    // 期限フィルタが効いて、期限のない日用品は一覧から消える
    expect(queryByText("食器用洗剤")).toBeNull();

    // 日用品タブへ切り替える
    await act(async () => {
      fireEvent.click(getAllByRole("tab")[2]!);
    });

    // 食品タブで設定した期限フィルタが持ち越されず、日用品が一覧に表示される
    expect(queryByText("食器用洗剤")).not.toBeNull();
  });

  it("選択中のタブに対応する tabpanel が存在する (accessibility.md §5)", async () => {
    const { getAllByRole, getByRole } = await renderPage();
    const selectedTab = getAllByRole("tab").find(
      (tab) => tab.getAttribute("aria-selected") === "true",
    );
    const panel = getByRole("tabpanel");
    expect(panel.id).toBe(selectedTab!.getAttribute("aria-controls"));
    expect(panel.getAttribute("aria-labelledby")).toBe(selectedTab!.id);
  });

  it("クイックフィルターチップの選択状態がaria-pressedで伝わる (#901)", async () => {
    itemsspy.mockReturnValue({
      data: [makeItem({ id: "expired", expiry_date: "2000-01-01", units: 1 })],
      isLoading: false,
      error: null,
    } as ReturnType<typeof useItemsModule.useItems>);
    const { getByRole } = await renderPage();

    getByRole("button", { name: /すべて|all/i, pressed: true });
    const expiredChip = getByRole("button", { name: /期限切れ|expired/i, pressed: false });

    await act(async () => {
      fireEvent.click(expiredChip);
    });

    getByRole("button", { name: /期限切れ|expired/i, pressed: true });
    getByRole("button", { name: /すべて|all/i, pressed: false });
  });
  it("検索結果が0件のとき「在庫がありません」ではなく「該当なし」を表示する (#1139)", async () => {
    const item = makeItem({ id: "milk", name: "牛乳" });
    itemsspy.mockImplementation(
      (filters?: { search?: string }) =>
        ({
          data: filters?.search ? [] : [item],
          isLoading: false,
          error: null,
        }) as ReturnType<typeof useItemsModule.useItems>,
    );

    const user = userEvent.setup();
    const { getByPlaceholderText, findByText, queryByText } = await renderPage();
    await user.type(getByPlaceholderText(/search by name|商品名・バーコードで検索/i), "zzz");

    await findByText(i18n.t("noMatchingItems", { ns: "items" }));
    expect(queryByText(i18n.t("firstAddHint", { ns: "items" }))).toBeNull();
  });

  it("フィルタで非表示になった選択アイテムは一括選択数に含まれない (#1140)", async () => {
    const milk = makeItem({ id: "milk", name: "牛乳" });
    const bread = makeItem({ id: "bread", name: "パン" });
    itemsspy.mockImplementation(
      (filters?: { search?: string }) =>
        ({
          data: filters?.search ? [bread] : [milk, bread],
          isLoading: false,
          error: null,
        }) as ReturnType<typeof useItemsModule.useItems>,
    );

    const user = userEvent.setup();
    const { getByPlaceholderText, getByRole, getAllByText } = await renderPage();
    await user.click(getByRole("button", { name: i18n.t("bulkSelect", { ns: "items" }) }));
    await user.click(getByRole("checkbox", { name: /牛乳/ }));
    expect(
      getAllByText(i18n.t("bulkSelectedCount", { ns: "items", count: 1 })).length,
    ).toBeGreaterThan(0);

    await user.type(getByPlaceholderText(/search by name|商品名・バーコードで検索/i), "パン");
    await waitFor(() =>
      expect(
        getAllByText(i18n.t("bulkSelectedCount", { ns: "items", count: 0 })).length,
      ).toBeGreaterThan(0),
    );
  });

  describe("予算のチップ (#1500)", () => {
    const chipText = (percent: number) => i18n.t("stats:budgetBannerMessage", { percent });
    const stubBudget = (percentUsed: number, tier: "normal" | "caution" | "over") =>
      spyOn(useStatsModule, "useBudgetStatus").mockReturnValue({
        status: { monthlyBudget: 100, currentSpend: percentUsed, percentUsed, tier },
        isLoading: false,
        isError: false,
        refetch: () => {},
      });

    it.each([
      ["caution", 85],
      ["over", 120],
    ] as const)("ほかの通知が無くても、%s なら表示する", async (tier, percent) => {
      const budgetSpy = stubBudget(percent, tier);
      const { getByText } = await renderPage();
      expect(getByText(chipText(percent))).toBeTruthy();
      budgetSpy.mockRestore();
    });

    it("80% 未満なら表示しない", async () => {
      const budgetSpy = stubBudget(50, "normal");
      const { queryByText } = await renderPage();
      expect(queryByText(chipText(50))).toBeNull();
      budgetSpy.mockRestore();
    });
  });

  it("買い物リストへの一括追加は、追加済みのアイテムの希望数を増やさない経路を使う (#1508)", async () => {
    await renderPage();
    expect(upsertShoppingItemSpy.mock.calls).toContainEqual([{ fromAlert: true }]);
  });
});
