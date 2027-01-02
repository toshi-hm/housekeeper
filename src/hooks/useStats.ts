import { useQuery } from "@tanstack/react-query";

import { useAllConsumptionLogs } from "@/hooks/useConsumptionLogs";
import { LOTS_KEY } from "@/hooks/useItemLots";
import { useItems, useItemsForExport } from "@/hooks/useItems";
import { useCategories } from "@/hooks/useMasterData";
import { useUserSettings } from "@/hooks/useUserSettings";
import { supabase } from "@/lib/supabase";
import { fetchAllPages } from "@/lib/supabasePagination";
import { dropExpiryForDailyGoods, type Item } from "@/types/item";
import {
  type BudgetStatus,
  computeBudgetStatus,
  computeCategoryStats,
  computeCategoryValueStats,
  computeConsumptionSpeedRanking,
  computeExpiryDistribution,
  computeForecastAlerts,
  computeMonthlyConsumption,
  computeMonthlySpending,
  computeMonthlyWasteStats,
  computeStorePriceComparisons,
  DEFAULT_FORECAST_LOOKBACK_DAYS,
  type LotValueRow,
  type RawWasteItem,
  type SpendingLotRow,
  type StorePriceLotRow,
  toBaseUnitLog,
} from "@/types/stats";

export const useCategoryStats = () => {
  const {
    data: items = [],
    isLoading: itemsLoading,
    isLoadingError: itemsError,
  } = useItems({}, "created_at");
  const {
    data: categories = [],
    isLoading: categoriesLoading,
    isLoadingError: categoriesError,
  } = useCategories();
  const categoryMap = Object.fromEntries(categories.map((c) => [c.id, c.name]));
  return {
    stats: computeCategoryStats(items, categoryMap),
    isLoading: itemsLoading || categoriesLoading,
    isError: itemsError || categoriesError,
  };
};

const fetchAllLotsForValue = async (): Promise<LotValueRow[]> => {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  // #622: a single unbounded select silently truncates once a user's
  // item_lots exceed PostgREST's row cap (default 1000). Page through with a
  // stable order (id) instead.
  return fetchAllPages(async (from, to) => {
    const { data, error } = await supabase
      .from("item_lots")
      .select("item_id, units, opened_remaining, unit_price")
      .order("id", { ascending: true })
      .range(from, to);
    if (error) throw new Error(error.message);
    return (data ?? []) as LotValueRow[];
  });
};

const useAllLotsForValue = () =>
  useQuery<LotValueRow[]>({
    queryKey: [...LOTS_KEY, "value-all"],
    queryFn: fetchAllLotsForValue,
    staleTime: 30_000,
  });

const fetchAllLotsForSpending = async (): Promise<SpendingLotRow[]> => {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  // #652: 同じ #622 の行数上限バグを再発させないよう、fetchAllLotsForValue と
  // 同様にページングする。
  return fetchAllPages(async (from, to) => {
    const { data, error } = await supabase
      .from("item_lots")
      .select("unit_price, purchased_units, purchase_date")
      .order("id", { ascending: true })
      .range(from, to);
    if (error) throw new Error(error.message);
    return (data ?? []) as SpendingLotRow[];
  });
};

/** 月次支出トレンド（#633）。単価または購入日未設定のロットは集計から除外される。 */
export const useMonthlySpending = (months = 6, options?: { enabled?: boolean }) => {
  const {
    data: lots = [],
    isLoading,
    isLoadingError: isError,
    refetch,
  } = useQuery<SpendingLotRow[]>({
    queryKey: [...LOTS_KEY, "spending-all"],
    queryFn: fetchAllLotsForSpending,
    staleTime: 30_000,
    enabled: options?.enabled,
  });
  return { data: computeMonthlySpending(lots, months), isLoading, isError, refetch };
};

/**
 * 月次予算超過アラート（#991）。当月分の支出のみ（`useMonthlySpending(1)`）を
 * `user_settings.monthly_budget` と比較する。予算未設定の場合は `status: null` を返し、
 * `BudgetBanner` はこれを非表示の合図として使う。取得エラー時（`isError`）は
 * 予算未設定と区別できるよう `status: null` とは別に扱うこと（#1077）。
 */
export const useBudgetStatus = () => {
  const {
    data: settings,
    isLoading: settingsLoading,
    isLoadingError: settingsError,
    refetch: refetchSettings,
  } = useUserSettings();
  const {
    data: monthlySpending,
    isLoading: spendingLoading,
    isError: spendingError,
    refetch: refetchSpending,
  } = useMonthlySpending(1, { enabled: !!settings?.monthly_budget });
  const currentSpend = monthlySpending[0]?.total ?? 0;
  const status: BudgetStatus | null = computeBudgetStatus(currentSpend, settings?.monthly_budget);
  return {
    status,
    isLoading: settingsLoading || spendingLoading,
    isError: settingsError || spendingError,
    refetch: () => {
      void refetchSettings();
      void refetchSpending();
    },
  };
};

/** カテゴリ別在庫総額（#342）。単価未設定のロットは集計から除外される。 */
export const useCategoryValueStats = () => {
  const {
    data: items = [],
    isLoading: itemsLoading,
    isLoadingError: itemsError,
  } = useItems({}, "created_at");
  const {
    data: categories = [],
    isLoading: categoriesLoading,
    isLoadingError: categoriesError,
  } = useCategories();
  const {
    data: lots = [],
    isLoading: lotsLoading,
    isLoadingError: lotsError,
  } = useAllLotsForValue();
  const categoryMap = Object.fromEntries(categories.map((c) => [c.id, c.name]));
  const itemCategoryMap = Object.fromEntries(items.map((i) => [i.id, i.category_id ?? null]));
  const itemContentAmountMap = Object.fromEntries(items.map((i) => [i.id, i.content_amount]));
  return {
    stats: computeCategoryValueStats(lots, itemCategoryMap, itemContentAmountMap, categoryMap),
    isLoading: itemsLoading || categoriesLoading || lotsLoading,
    isError: itemsError || categoriesError || lotsError,
  };
};

export const useExpiryDistribution = (warningDays?: number) => {
  const {
    data: items = [],
    isLoading: itemsLoading,
    isLoadingError: itemsError,
  } = useItems({}, "created_at");
  const {
    data: categories = [],
    isLoading: categoriesLoading,
    isLoadingError: categoriesError,
  } = useCategories();
  // 他画面と同じく、日用品へ切り替えたアイテムに残った期限は数えない (#1467)
  const categoryById = Object.fromEntries(categories.map((c) => [c.id, c]));
  return {
    distribution: computeExpiryDistribution(
      dropExpiryForDailyGoods(items, categoryById),
      warningDays,
    ),
    isLoading: itemsLoading || categoriesLoading,
    isError: itemsError || categoriesError,
  };
};

export const useMonthlyConsumption = (months = 6) => {
  const { data: logs = [], isLoading, isLoadingError: isError } = useAllConsumptionLogs();
  return { data: computeMonthlyConsumption(logs.map(toBaseUnitLog), months), isLoading, isError };
};

export interface ConsumptionSpeedRankingEntry {
  itemId: string;
  name: string;
  dailyRate: number;
  unit: string;
  logCount: number;
  trend: "accelerating" | "decelerating" | "steady" | "insufficient-data";
}

/** 消費速度ランキング（統計ページ）。直近 windowDays 日間の消費ペースで降順ソートする。 */
export const useConsumptionSpeedRanking = (windowDays = DEFAULT_FORECAST_LOOKBACK_DAYS) => {
  const {
    data: logs = [],
    isLoading: logsLoading,
    isLoadingError: logsError,
  } = useAllConsumptionLogs();
  const {
    data: items = [],
    isLoading: itemsLoading,
    isLoadingError: itemsError,
  } = useItems({}, "created_at");
  const nameMap = Object.fromEntries(items.map((item) => [item.id, item.name]));
  const unitMap = new Map(items.map((item) => [item.id, item.content_unit]));
  const ranking: ConsumptionSpeedRankingEntry[] = computeConsumptionSpeedRanking(
    logs,
    unitMap,
    windowDays,
  ).map((entry) => ({ ...entry, name: nameMap[entry.itemId] ?? "?" }));
  return { ranking, isLoading: logsLoading || itemsLoading, isError: logsError || itemsError };
};

/**
 * 消費ペースからの予測残日数が thresholdDays 以内のアイテムを抽出する（低在庫アラート強化 #392）。
 * items は呼び出し側が既に取得済みのものを渡す（ダッシュボードの一覧取得と重複フェッチしないため）。
 */
export const useForecastAlerts = (
  items: Array<Pick<Item, "id" | "units" | "content_amount" | "content_unit" | "opened_remaining">>,
  thresholdDays: number,
  options?: { enabled?: boolean },
) => {
  const { data: logs = [], isLoading, isLoadingError: isError } = useAllConsumptionLogs(options);
  return { alerts: computeForecastAlerts(items, logs, thresholdDays), isLoading, isError };
};

// --- Food-waste dashboard (#494) ---

/** 廃棄理由（deletion_reason = 'expired_waste'）でソフトデリートされたアイテムを全件取得する。
 *  通常の `useItems` は `deleted_at IS NULL` でフィルタするため使えない。 */
const fetchAllWasteItems = async (): Promise<RawWasteItem[]> => {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  // #663: 同じ #622 の行数上限バグを再発させないよう、fetchAllLotsForValue と
  // 同様にページングする。ソート列（id）が一意なので安定した順序でページングできる。
  return fetchAllPages(async (from, to) => {
    const { data, error } = await supabase
      .from("items")
      .select("id, category_id, content_amount, deleted_at")
      .eq("deletion_reason", "expired_waste")
      .not("deleted_at", "is", null)
      .order("id", { ascending: true })
      .range(from, to);
    if (error) throw new Error(error.message);
    return (data ?? []) as RawWasteItem[];
  });
};

const useAllWasteItems = () =>
  useQuery<RawWasteItem[]>({
    queryKey: ["waste-items-all"],
    queryFn: fetchAllWasteItems,
    staleTime: 0,
  });

const fetchAllLotsForStorePrice = async (): Promise<StorePriceLotRow[]> => {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  // #663と同じ理由でページングする（PostgRESTのデフォルト行数上限対策）。
  return fetchAllPages(async (from, to) => {
    const { data, error } = await supabase
      .from("item_lots")
      .select("item_id, store_name, unit_price, purchase_date, created_at")
      .not("store_name", "is", null)
      .not("unit_price", "is", null)
      .order("id", { ascending: true })
      .range(from, to);
    if (error) throw new Error(error.message);
    return (data ?? []) as StorePriceLotRow[];
  });
};

/** 統計ページ用: 複数店舗の単価が記録されているアイテムの店舗別価格比較一覧（#697）。 */
export const useStorePriceComparisons = () => {
  const {
    data: lots = [],
    isLoading: lotsLoading,
    isLoadingError: lotsError,
  } = useQuery<StorePriceLotRow[]>({
    queryKey: [...LOTS_KEY, "store-price-comparisons-all"],
    queryFn: fetchAllLotsForStorePrice,
    staleTime: 30_000,
  });
  const {
    data: items = [],
    isLoading: itemsLoading,
    isLoadingError: itemsError,
  } = useItemsForExport();
  const itemNameMap = Object.fromEntries(items.map((i) => [i.id, i.name]));
  return {
    data: computeStorePriceComparisons(lots, itemNameMap),
    isLoading: lotsLoading || itemsLoading,
    isError: lotsError || itemsError,
  };
};

export const useWasteStats = (months = 6) => {
  const {
    data: items = [],
    isLoading: itemsLoading,
    isLoadingError: itemsError,
  } = useAllWasteItems();
  const {
    data: categories = [],
    isLoading: categoriesLoading,
    isLoadingError: categoriesError,
  } = useCategories();
  // #1100: 廃棄時点でそのアイテムに残っていたロット（unit_price）から推定金額を
  // 算出する。ソフトデリートはitem_lots行を消さないため、在庫総額計算
  // （useCategoryValueStats）と同じ全ロット取得を再利用できる。
  const {
    data: lots = [],
    isLoading: lotsLoading,
    isLoadingError: lotsError,
  } = useAllLotsForValue();
  const categoryMap = Object.fromEntries(categories.map((c) => [c.id, c.name]));
  return {
    data: computeMonthlyWasteStats(items, lots, categoryMap, months),
    isLoading: itemsLoading || categoriesLoading || lotsLoading,
    isError: itemsError || categoriesError || lotsError,
  };
};

/** 評価が毎週続いている場合に、`last_evaluated_week` が今日から離れる最大の日数。
 *  前々週の月曜から、バッチが動く次の月曜まで。時差と送信時刻の分として 2 日足す。 */
const MAX_WASTE_STREAK_AGE_DAYS = 16;

/** ダイジェストを無効にした間など、評価が止まっている記録を「連続中」と見せない（#1563）。 */
const isWasteStreakCurrent = (lastEvaluatedWeek: string | null, now = new Date()): boolean =>
  lastEvaluatedWeek !== null &&
  now.getTime() - Date.parse(lastEvaluatedWeek) < MAX_WASTE_STREAK_AGE_DAYS * 24 * 60 * 60 * 1000;

/** waste_streaks.current_streak_weeks（#925）。行はsend-waste-digest Edge Functionの
 *  週次バッチでのみ作成・更新される（クライアント側では書き込まない、RLSはSELECT
 *  のみを許可）。行がまだ存在しない（未評価/新規ユーザー）場合は0として扱う。 */
const fetchWasteStreak = async (): Promise<number> => {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const { data, error } = await supabase
    .from("waste_streaks")
    .select("current_streak_weeks, last_evaluated_week")
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data && isWasteStreakCurrent(data.last_evaluated_week) ? data.current_streak_weeks : 0;
};

export const useWasteStreak = () =>
  useQuery<number>({
    queryKey: ["waste-streak"],
    queryFn: fetchWasteStreak,
    staleTime: 30_000,
  });
