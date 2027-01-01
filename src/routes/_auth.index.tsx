import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  AlertTriangle,
  CalendarDays,
  Camera,
  CheckSquare,
  ChefHat,
  Download,
  Plus,
  Receipt,
  Search,
  ShoppingCart,
  SlidersHorizontal,
  Wallet,
  X,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ViewModeToggle } from "@/components/atoms/ViewModeToggle";
import { BulkActionBar } from "@/components/molecules/BulkActionBar";
import { BulkMoveDialog } from "@/components/molecules/BulkMoveDialog";
import { ConfirmDialog } from "@/components/molecules/ConfirmDialog";
import { DeletionReasonDialog } from "@/components/molecules/DeletionReasonDialog";
import { ExpiryRecipeSuggestions } from "@/components/molecules/ExpiryRecipeSuggestions";
import { ItemCard } from "@/components/molecules/ItemCard";
import { ItemListRow } from "@/components/molecules/ItemListRow";
import { ItemListSkeleton } from "@/components/molecules/ItemListSkeleton";
import { ItemTypeTabs } from "@/components/molecules/ItemTypeTabs";
import { PullToRefresh } from "@/components/molecules/PullToRefresh";
import { QuickMemoSheet } from "@/components/molecules/QuickMemoSheet";
import { BudgetBanner } from "@/components/organisms/BudgetBanner";
import {
  DashboardNotificationCenter,
  type NotificationChip,
} from "@/components/organisms/DashboardNotificationCenter";
import { TodayMealPlanCard } from "@/components/organisms/TodayMealPlanCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useAutoArchiveExpiredItems } from "@/hooks/useAutoArchive";
import { type ConsumeItemUndo, undoConsumeItem, useConsumeItem } from "@/hooks/useConsumeItem";
import { useSignedItemImages } from "@/hooks/useItemImage";
import { LOTS_KEY } from "@/hooks/useItemLots";
import {
  type BulkAction,
  type ItemFilters,
  type ItemSortKey,
  useBulkItemAction,
  useItems,
  useUpdateItem,
} from "@/hooks/useItems";
import { useCategories, useStorageLocations } from "@/hooks/useMasterData";
import { useRecipeSuggestions } from "@/hooks/useRecipeSuggestions";
import { useUpsertShoppingItem } from "@/hooks/useShoppingList";
import { useBudgetStatus, useForecastAlerts } from "@/hooks/useStats";
import { useUndoableAction } from "@/hooks/useUndoableAction";
import { useUserSettings } from "@/hooks/useUserSettings";
import { useViewMode } from "@/hooks/useViewMode";
import { dashboardSearchSchema } from "@/lib/dashboardSearch";
import {
  type ItemTypeTab,
  itemTypeTabId,
  itemTypeTabPanelId,
  parseItemTypeTab,
} from "@/lib/itemType";
import { OfflineError } from "@/lib/requireOnline";
import { safeGetItem, safeSetItem } from "@/lib/safeStorage";
import { pruneSelection, toggleId, toggleSelectAll } from "@/lib/selection";
import { useToast } from "@/lib/toast-context";
import { isWarrantyDue } from "@/lib/warranty";
import {
  DEFAULT_LOW_STOCK_FORECAST_DAYS,
  DEFAULT_STOCKTAKE_ALERT_DAYS,
  dropExpiryForDailyGoods,
  getExpiryStatus,
  isBackupExportOverdue,
  isItemUnverified,
  type Item,
  type ItemDeletionReason,
  resolveItemType,
  resolveOpenedAlertThresholdDays,
} from "@/types/item";
import { excludeAlreadyAlertedForecastAlerts } from "@/types/stats";

interface QuickConsumeUndoPayload {
  itemId: string;
  itemName: string;
  undo: ConsumeItemUndo;
}

const PAGE_SIZE = 40;

const SEARCH_DEBOUNCE_MS = 300;

interface SearchInputProps {
  value: string;
  placeholder: string;
  onDebouncedChange: (value: string) => void;
}

/**
 * キー入力ごとのURL遷移を避けるため、ローカルstateで入力を受けてからデバウンスする。
 *
 * 以前は親で `key={value}` を指定して外部変化(戻る/進む等)に再マウントで追従していたが、
 * デバウンス確定 → URL更新 → key変化 で入力中にコンポーネントが毎回作り直され、
 * フォーカスが外れて入力を継続できず、IME変換中は文字が重複する不具合があった (#527)。
 *
 * そのため再マウントはやめ、以下で追従する:
 * - IME変換中 (isComposing) はデバウンス発火を抑止し、変換確定時にまとめて反映する
 * - 自分が発火した更新の「エコー」はスキップし、外部要因の変化のみローカルstateへ同期する
 */
const SearchInput = ({
  value: externalValue,
  placeholder,
  onDebouncedChange,
}: SearchInputProps) => {
  const [value, setValue] = useState(externalValue);
  const isComposingRef = useRef(false);
  // 最後に emit / 同期した値。自分の更新のエコーと外部変化を区別するために使う
  const lastSyncedRef = useRef(externalValue);
  // IME変換確定を検知するためのカウンタ。React 19 は変換中も onChange を発火するため、
  // 確定時の値が変換中の最終値と同一になり setValue が bail-out してデバウンスが動かない。
  // 確定のたびにこの値を増やして、値が同一でもデバウンスeffectを再実行させる。
  const [compositionSeq, setCompositionSeq] = useState(0);

  // 戻る/進む等の外部要因でURLのsearchが変わったときだけローカルstateへ同期する。
  // 自分がemitした値のエコー (externalValue === lastSyncedRef) では上書きしない。
  useEffect(() => {
    if (externalValue !== lastSyncedRef.current) {
      lastSyncedRef.current = externalValue;
      setValue(externalValue);
    }
  }, [externalValue]);

  useEffect(() => {
    // IME変換中はまだ確定していないため、デバウンス発火しない
    if (isComposingRef.current) return;
    if (value === lastSyncedRef.current) return;
    const timer = setTimeout(() => {
      lastSyncedRef.current = value;
      onDebouncedChange(value);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, compositionSeq]);

  return (
    <div className="relative flex-1">
      <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        className="pl-10"
        placeholder={placeholder}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onCompositionStart={() => {
          isComposingRef.current = true;
        }}
        onCompositionEnd={(e) => {
          isComposingRef.current = false;
          // 変換確定後の値でstateを更新し、デバウンスeffectを発火させる。
          // 値が変換中の最終値と同一でも、compositionSeq を増やして確実に再発火させる。
          setValue(e.currentTarget.value);
          setCompositionSeq((n) => n + 1);
        }}
      />
    </div>
  );
};

export const DashboardPage = () => {
  const { t } = useTranslation("items");
  const { t: tc } = useTranslation("common");
  const categoryFilterId = useId();
  const locationFilterId = useId();
  const expiryFilterId = useId();
  const sortFilterId = useId();
  const { data: categories = [] } = useCategories();
  const { data: locations = [] } = useStorageLocations();
  const { data: userSettings } = useUserSettings();
  const warningDays = userSettings?.expiry_warning_days;
  useAutoArchiveExpiredItems(userSettings?.auto_archive_after_days);
  const consumeItem = useConsumeItem();
  // 期限の通知は使い切るまで残るため、追加済みのアイテムに押すたび希望数を足さない（#1508）
  const upsertShoppingItem = useUpsertShoppingItem({ fromAlert: true });
  const { toast } = useToast();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [isBulkAdding, setIsBulkAdding] = useState(false);

  // クイック消費の取り消し（#478）: useCalendarConsume と同じ
  // useUndoableAction 上に実装し、数秒のUndoウィンドウ内であれば
  // トーストのアクションボタンから元の在庫状態へ戻せる。
  const quickConsumeUndo = useUndoableAction<QuickConsumeUndoPayload>({
    durationMs: 6000,
    message: (payload) => t("quickConsumeSuccess", { name: payload.itemName }),
    undoLabel: tc("undo"),
    onUndo: async (_id, payload) => {
      try {
        await undoConsumeItem(payload.undo);
        await Promise.all([
          qc.invalidateQueries({ queryKey: ["items"] }),
          qc.invalidateQueries({ queryKey: [...LOTS_KEY, payload.itemId] }),
          qc.invalidateQueries({ queryKey: ["consumption-logs", payload.itemId] }),
          qc.invalidateQueries({ queryKey: ["consumption-logs-all"] }),
          qc.invalidateQueries({ queryKey: ["shopping"] }),
        ]);
        toast(tc("undoSuccess"), "success");
      } catch (err) {
        toast(err instanceof OfflineError ? tc("offlineError") : tc("unknownError"), "error");
        throw err;
      }
    },
  });

  const {
    q: search,
    cat: categoryId,
    loc: locationId,
    expiry: expiryFilter,
    type: itemTypeParam,
  } = Route.useSearch();
  const itemTypeTab = parseItemTypeTab(itemTypeParam);
  const detailDashboardSearch =
    search || categoryId || locationId || expiryFilter || itemTypeTab !== "all"
      ? { q: search, cat: categoryId, loc: locationId, expiry: expiryFilter, type: itemTypeTab }
      : undefined;

  const setSearch = (v: string) =>
    void navigate({ to: "/", search: (prev) => ({ ...prev, q: v }), replace: true });
  const setCategoryId = (v: string) =>
    void navigate({ to: "/", search: (prev) => ({ ...prev, cat: v }), replace: true });
  const setLocationId = (v: string) =>
    void navigate({ to: "/", search: (prev) => ({ ...prev, loc: v }), replace: true });
  const setExpiryFilter = (v: string) =>
    void navigate({ to: "/", search: (prev) => ({ ...prev, expiry: v }), replace: true });

  const [sort, setSort] = useState<ItemSortKey>(() => {
    const saved = safeGetItem("dashboard.sort");
    return isItemSortKey(saved) ? saved : "created_at";
  });
  // 日用品タブでは dropExpiryForDailyGoods により expiry_date/expiry_type が
  // 常にnull扱いになるため、期限順ソートは意味を持たない (#998)。保存された
  // `sort` 自体は書き換えず（食料品タブへ戻したときの利用者の選択を保つ）、
  // 日用品タブを見ている間だけクエリ・並び替えSelect双方に効く実効値を導出する。
  const effectiveSort: ItemSortKey =
    itemTypeTab === "daily_goods" && sort === "expiry_date" ? "created_at" : sort;

  const setItemTypeTab = (v: ItemTypeTab) => {
    void navigate({ to: "/", search: (prev) => ({ ...prev, type: v }), replace: true });
  };

  // 日用品タブでは期限フィルタも意味を持たない (#998)。タブ切り替え時に限らず、
  // 直接URL遷移・ブックマーク・PWA復元など itemTypeTab が daily_goods になり
  // 得るあらゆる経路で、食料品タブ由来の期限フィルタが残ったまま一覧が0件に
  // 見えてしまう事故を防ぐため、itemTypeTab 自体を起点にリセットする
  // （クリックハンドラ内だけに置くとそれ以外の経路をすり抜ける）。
  useEffect(() => {
    if (itemTypeTab !== "daily_goods" || expiryFilter === "") return;
    void navigate({ to: "/", search: (prev) => ({ ...prev, expiry: "" }), replace: true });
  }, [itemTypeTab, expiryFilter, navigate]);

  const [showFilters, setShowFilters] = useState(false);
  const { viewMode, setViewMode } = useViewMode();
  const [hideEmpty, setHideEmpty] = useState(() => {
    const saved = safeGetItem("dashboard.hideEmpty");
    return saved !== null ? saved === "true" : true;
  });
  const [quickConsumingId, setQuickConsumingId] = useState<string | null>(null);

  // クイックメモ（#380）
  const [memoItem, setMemoItem] = useState<Item | null>(null);
  const updateMemoItem = useUpdateItem(memoItem?.id ?? "");

  const handleSaveMemo = (notes: string) => {
    if (!memoItem) return;
    updateMemoItem.mutate(
      { notes },
      {
        onSuccess: () => {
          toast(t("quickMemoSuccess"), "success");
          setMemoItem(null);
        },
      },
    );
  };

  // 一括操作（#359）
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIdsRaw, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkMoveDialog, setBulkMoveDialog] = useState<"location" | "category" | null>(null);
  const [bulkConfirm, setBulkConfirm] = useState<"consume" | "delete" | null>(null);
  const bulkAction = useBulkItemAction();

  const exitSelectionMode = () => {
    setSelectionMode(false);
    setSelectedIds(new Set());
    setBulkMoveDialog(null);
    setBulkConfirm(null);
  };

  const runBulkAction = async (
    action: BulkAction,
    targetId?: string | null,
    reason?: ItemDeletionReason,
  ) => {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    try {
      await bulkAction.mutateAsync({ action, ids, targetId, reason });
      exitSelectionMode();
    } catch {
      // Error toast is handled by useBulkItemAction.onError
    }
  };

  const handleQuickConsume = async (item: Item) => {
    if (quickConsumingId) return;
    setQuickConsumingId(item.id);
    try {
      const result = await consumeItem.mutateAsync({
        item,
        deltaAmount: item.content_amount,
        clampToLotRemaining: true,
      });
      // Success toast (with an Undo action) is shown by quickConsumeUndo.start
      // instead of a plain toast() call here, so a mistaken tap can be
      // reversed within the undo window (#478).
      quickConsumeUndo.start(crypto.randomUUID(), {
        itemId: item.id,
        itemName: item.name,
        undo: result._undo,
      });
    } catch {
      // Error toast is handled by useConsumeItem.onError
    } finally {
      setQuickConsumingId(null);
    }
  };

  const filters: ItemFilters = {
    search: search || undefined,
    categoryId: categoryId || undefined,
    storageLocationId: locationId || undefined,
  };

  // Alerts must not disappear when the visible list is narrowed by search,
  // category, location, expiry, sorting, or the hide-empty preference.
  const { data: rawAllItems = [] } = useItems({}, "created_at");
  // 裏での再取得だけが失敗したときは、取得済みの一覧を出し続ける（#1558）。
  const { data: rawItems = [], isLoading, isLoadingError } = useItems(filters, effectiveSort);

  const categoryMap = Object.fromEntries(categories.map((c) => [c.id, c.name]));
  const locationMap = Object.fromEntries(locations.map((l) => [l.id, l.name]));
  // #752: id -> category, so ItemCard/ItemListRow can resolve each item's
  // effective opened-alert threshold (item override falls back to the
  // category default) without needing the full category list themselves.
  const categoryById = Object.fromEntries(categories.map((c) => [c.id, c]));

  // 種別（食料品 / 日用品）の解決。カテゴリの既定値が要るため、サーバー側
  // （Supabaseクエリ）ではなくクライアント側で行う（expiryStatus / hideEmpty と
  // 同じ扱い、docs/specs/features/item-type.md）。
  const itemTypeOf = (item: Item) =>
    resolveItemType(item, item.category_id ? categoryById[item.category_id] : null);

  // ItemForm から日用品として保存すると expiry_date は消えるが、既存カテゴリを
  // 後から日用品へ切り替えた場合は、食料品時代に入力された expiry_date が
  // DB に残る。それをそのまま流すと、日用品タブに置いたアイテムが期限バッジ・
  // 期限バナー・期限クイックチップに出続けてしまう。ここで一度落として
  // おけば、一覧側の全経路（絞り込み・件数・カード表示）が一貫する。
  const allItems = dropExpiryForDailyGoods(rawAllItems, categoryById);
  const items = dropExpiryForDailyGoods(rawItems, categoryById);

  const baseFiltered = items.filter((item) => !hideEmpty || item.units > 0);

  const matchesExpiryFilter = (item: Item) => {
    if (!expiryFilter || expiryFilter === "all") return true;
    return getExpiryStatus(item.expiry_date, warningDays) === expiryFilter;
  };

  const matchesItemTypeTab = (item: Item) =>
    itemTypeTab === "all" || itemTypeOf(item) === itemTypeTab;

  // タブの件数は「そのタブに切り替えたときに出る件数」= 期限絞り込みまで適用した
  // 集合から数える。逆に期限クイックチップの件数は、種別タブを適用した集合から
  // 数える（どちらも押した結果の表示件数と一致させるため）。
  const expiryFiltered = baseFiltered.filter(matchesExpiryFilter);
  const typeFiltered = baseFiltered.filter(matchesItemTypeTab);
  const itemTypeCounts: Record<ItemTypeTab, number> = {
    all: expiryFiltered.length,
    food: expiryFiltered.filter((item) => itemTypeOf(item) === "food").length,
    daily_goods: expiryFiltered.filter((item) => itemTypeOf(item) === "daily_goods").length,
  };
  const filtered = typeFiltered.filter(matchesExpiryFilter);
  // フィルタ変更で画面から消えた選択は無効にする（見えないアイテムへの一括操作を防ぐ、#1140）
  const selectedIds = pruneSelection(
    selectedIdsRaw,
    filtered.map((i) => i.id),
  );

  const filtersKey = `${search}|${categoryId}|${locationId}|${expiryFilter}|${itemTypeTab}|${hideEmpty}|${effectiveSort}`;
  const [prevFiltersKey, setPrevFiltersKey] = useState(filtersKey);
  const [displayCount, setDisplayCount] = useState(PAGE_SIZE);
  const sentinelRef = useRef<HTMLDivElement>(null);

  // Reset pagination when filters change (render-phase state update per React docs)
  if (prevFiltersKey !== filtersKey) {
    setPrevFiltersKey(filtersKey);
    setDisplayCount(PAGE_SIZE);
  }

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setDisplayCount((prev) => Math.min(prev + PAGE_SIZE, filtered.length));
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [filtered.length]);

  const visibleItems = filtered.slice(0, displayCount);
  const { data: imageUrlsByPath } = useSignedItemImages(
    viewMode === "grid" ? visibleItems.map((item) => item.image_path) : [],
  );

  // 期限バナー（見出し件数・アコーディオン内訳・一括追加ボタン）は在庫が残っている
  // (units > 0) 期限切れ/期限間近アイテムのみを対象にする。見出しの urgentCount も
  // この units > 0 の集合から算出し、内訳・ボタン対象と件数を一致させる (#450)。
  const urgentItems = allItems.filter((item) => {
    const status = getExpiryStatus(item.expiry_date, warningDays);
    return (status === "expired" || status === "expiring-soon") && item.units > 0;
  });
  const expiredItems = urgentItems.filter(
    (item) => getExpiryStatus(item.expiry_date, warningDays) === "expired",
  );
  const expiringSoonItems = urgentItems.filter(
    (item) => getExpiryStatus(item.expiry_date, warningDays) === "expiring-soon",
  );
  const urgentCount = urgentItems.length;

  // 期限切れ/期限間近アイテムを使い切れる外部レシピの提案 (#461)。
  // sanitizeItemNames (Edge Function側) と合わせて先頭5件までに絞る。
  const recipeSuggestItemNames = urgentItems.slice(0, 5).map((item) => item.name);
  const { data: recipeSuggestions = [], isLoading: isRecipeSuggestionsLoading } =
    useRecipeSuggestions(recipeSuggestItemNames);

  // クイックフィルターチップの件数。チップをタップしたときに表示される filtered
  // (typeFiltered を期限状態で絞ったもの) と一致させるため typeFiltered 基準で数える。
  const expiredCount = typeFiltered.filter(
    (item) => getExpiryStatus(item.expiry_date, warningDays) === "expired",
  ).length;
  const expiringSoonCount = typeFiltered.filter(
    (item) => getExpiryStatus(item.expiry_date, warningDays) === "expiring-soon",
  ).length;

  // 低在庫/消費ペース予測バナーも期限バナーと同様、検索/カテゴリ/保管場所/
  // hideEmpty設定で絞り込んでも消えてはならない (#618) ため allItems を対象にする。
  const lowStockItems = allItems.filter(
    (item) =>
      item.minimum_stock !== null &&
      item.minimum_stock !== undefined &&
      item.units <= item.minimum_stock,
  );

  // 消費ペースからの予測残日数が閾値以内のアイテム（#392）。既に minimum_stock ベースの
  // 低在庫バナーに載っているアイテムは重複表示しない（補完する）。買い物中モード
  // （`shoppingView.mergeLowStockAlerts`、#978）と同じ除外ロジックを共有する。
  const lowStockIds = new Set(lowStockItems.map((item) => item.id));
  const forecastThresholdDays =
    userSettings?.low_stock_forecast_days ?? DEFAULT_LOW_STOCK_FORECAST_DAYS;
  const { alerts: forecastAlerts } = useForecastAlerts(allItems, forecastThresholdDays);
  const forecastAlertItems = excludeAlreadyAlertedForecastAlerts(forecastAlerts, lowStockIds)
    .map((forecastAlert) => ({
      forecastAlert,
      item: allItems.find((item) => item.id === forecastAlert.itemId),
    }))
    .filter((entry): entry is { forecastAlert: (typeof forecastAlerts)[number]; item: Item } =>
      Boolean(entry.item),
    );

  // 棚卸し（在庫確認）未確認アラート (#375)
  const stocktakeAlertEnabled = userSettings?.stocktake_alert_enabled ?? false;
  const stocktakeAlertDays = userSettings?.stocktake_alert_days ?? DEFAULT_STOCKTAKE_ALERT_DAYS;
  const unverifiedItems = stocktakeAlertEnabled
    ? allItems.filter((item) => item.units > 0 && isItemUnverified(item, stocktakeAlertDays))
    : [];

  // JSONエクスポート（唯一のバックアップ/リカバリー導線）の未実行リマインダー (#815)。
  // userSettings 未取得の間（初回ロード中）は誤検知を避けるため出し分けない。
  const showBackupExportReminder = !!userSettings && isBackupExportOverdue(userSettings);

  // 通知センターはチップが 0 件だと中のバナーごと隠れるため、予算の注意・超過もチップにする（#1500）。
  const { status: budgetStatus } = useBudgetStatus();
  const budgetAlert = budgetStatus && budgetStatus.tier !== "normal" ? budgetStatus : null;

  // 通知センター（#624）のサマリーチップ。0件の種別は含めない。
  const warrantyItems = allItems.filter((item) =>
    isWarrantyDue(item, item.category_id ? categoryById[item.category_id] : null),
  );
  const notificationChips: (NotificationChip | false)[] = [
    warrantyItems.length > 0 && {
      key: "warranty",
      icon: <AlertTriangle className="h-4 w-4" />,
      text: t("warrantyAlert", { count: warrantyItems.length }),
    },
    budgetAlert !== null && {
      key: "budget",
      icon: (
        <Wallet
          className={`h-4 w-4 shrink-0 ${budgetAlert.tier === "over" ? "text-destructive" : "text-yellow-600"}`}
        />
      ),
      text: t("stats:budgetBannerMessage", { percent: budgetAlert.percentUsed }),
    },
    urgentCount > 0 && {
      key: "urgent",
      icon: <AlertTriangle className="h-4 w-4 shrink-0 text-yellow-600" />,
      text: t("urgentBanner", { count: urgentCount }),
    },
    lowStockItems.length > 0 && {
      key: "lowStock",
      icon: <AlertTriangle className="h-4 w-4 shrink-0 text-orange-600" />,
      text: t("lowStockBanner", { count: lowStockItems.length }),
    },
    forecastAlertItems.length > 0 && {
      key: "forecast",
      icon: <AlertTriangle className="h-4 w-4 shrink-0 text-blue-600" />,
      text: t("forecastAlertBanner", { count: forecastAlertItems.length }),
    },
    unverifiedItems.length > 0 && {
      key: "stocktake",
      icon: <AlertTriangle className="h-4 w-4 shrink-0 text-blue-600" />,
      text: t("stocktakeBanner", { count: unverifiedItems.length }),
    },
    showBackupExportReminder && {
      key: "backupExportReminder",
      icon: <Download className="h-4 w-4 shrink-0 text-blue-600" />,
      text: t("backupExportReminderBanner"),
    },
  ];
  const visibleNotificationChips = notificationChips.filter(
    (chip): chip is NotificationChip => chip !== false,
  );

  const handleBulkAddToShopping = async () => {
    if (isBulkAdding) return;
    setIsBulkAdding(true);
    try {
      await Promise.all(
        urgentItems.map((item) =>
          upsertShoppingItem.mutateAsync({
            name: item.name,
            linked_item_id: item.id,
            desired_units: 1,
          }),
        ),
      );
      toast(t("bulkAddToShoppingSuccess", { count: urgentItems.length }), "success");
      void navigate({ to: "/shopping" });
    } catch {
      // Error toast handled by useUpsertShoppingItem.onError
    } finally {
      setIsBulkAdding(false);
    }
  };

  return (
    <PullToRefresh
      className="space-y-4"
      disabled={selectionMode}
      onRefresh={() => qc.invalidateQueries({ queryKey: ["items"], refetchType: "all" })}
    >
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">{t("title")}</h1>
          <p className="text-sm text-muted-foreground">
            {filtered.length === typeFiltered.length
              ? t("itemCountLabel", { count: typeFiltered.length })
              : t("itemCountLabelFiltered", {
                  filtered: filtered.length,
                  total: typeFiltered.length,
                })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {selectionMode ? (
            <Button size="sm" variant="outline" onClick={exitSelectionMode}>
              <X className="mr-2 h-4 w-4" />
              {tc("cancel")}
            </Button>
          ) : (
            <>
              {items.length > 0 && (
                <Button size="sm" variant="outline" onClick={() => setSelectionMode(true)}>
                  <CheckSquare className="mr-2 h-4 w-4" />
                  {t("bulkSelect")}
                </Button>
              )}
              <Link to="/recipes">
                <Button size="icon" variant="outline" aria-label={t("recipes:recipesShortcut")}>
                  <ChefHat className="h-4 w-4" />
                </Button>
              </Link>
              <Link to="/meal-plan">
                <Button size="icon" variant="outline" aria-label={t("mealPlan:mealPlanShortcut")}>
                  <CalendarDays className="h-4 w-4" />
                </Button>
              </Link>
              <Link to="/items/receipt-scan">
                <Button
                  size="icon"
                  variant="outline"
                  aria-label={t("receiptScan:receiptScanShortcut")}
                >
                  <Receipt className="h-4 w-4" />
                </Button>
              </Link>
              <Link to="/items/shelf-scan">
                <Button size="icon" variant="outline" aria-label={t("shelfScan:shelfScanShortcut")}>
                  <Camera className="h-4 w-4" />
                </Button>
              </Link>
              <Link to="/items/new">
                <Button size="sm">
                  <Plus className="mr-2 h-4 w-4" />
                  {t("addItem")}
                </Button>
              </Link>
            </>
          )}
        </div>
      </div>

      {/* Selection mode sub-header */}
      {selectionMode && (
        <div className="flex items-center justify-between rounded-lg border bg-muted/40 px-4 py-2">
          <span className="text-sm font-medium">
            {t("bulkSelectedCount", { count: selectedIds.size })}
          </span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              setSelectedIds(
                toggleSelectAll(
                  selectedIds,
                  filtered.map((i) => i.id),
                ),
              )
            }
          >
            {selectedIds.size === filtered.length ? t("bulkDeselectAll") : t("bulkSelectAll")}
          </Button>
        </div>
      )}

      {/* #1035: 通知センターとは別に、開いた瞬間に「今日は何を作るか」「在庫は
          足りているか」がわかるよう常時表示する（折りたたみ式の通知センターの
          中に置くと、クリックしないと見えず毎日の主要動線として機能しないため）。 */}
      <TodayMealPlanCard />

      <DashboardNotificationCenter chips={visibleNotificationChips}>
        {warrantyItems.length > 0 && (
          <div className="space-y-2 rounded-lg border p-4">
            <p>{t("warrantyAlert", { count: warrantyItems.length })}</p>
            {warrantyItems.map((item) => (
              <Link
                key={item.id}
                to="/items/$itemId"
                params={{ itemId: item.id }}
                search={{ dashboard: detailDashboardSearch }}
                className="block text-sm underline"
              >
                {item.name} ({item.warranty_until})
              </Link>
            ))}
          </div>
        )}
        {/* 月次予算超過アラート（#991）。予算未設定なら何も表示しない。 */}
        <BudgetBanner />

        {/* Expiry alert banner */}
        {urgentCount > 0 && (
          <div className="space-y-4 rounded-lg border border-yellow-300 bg-yellow-50 p-4 text-yellow-800">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <p className="text-sm">
                <span className="font-medium">{t("urgentBanner", { count: urgentCount })}</span>
              </p>
            </div>
            <details className="rounded-md border border-yellow-200 bg-yellow-100/50 p-2">
              <summary className="cursor-pointer text-sm font-medium">
                {t("urgentBannerDetails")}
              </summary>
              <div className="mt-4 space-y-4 text-sm">
                <div>
                  <p className="mb-2 font-medium">{t("expiryStatus.expired")}</p>
                  {expiredItems.length === 0 ? (
                    <p className="text-xs text-yellow-700">{t("urgentBannerNoExpiredItems")}</p>
                  ) : (
                    <ul className="list-inside list-disc space-y-2">
                      {expiredItems.map((item) => (
                        <li key={item.id}>
                          <Link
                            className="underline decoration-yellow-800 underline-offset-2 hover:opacity-80"
                            to="/items/$itemId"
                            params={{ itemId: item.id }}
                            search={{ dashboard: detailDashboardSearch }}
                          >
                            {item.name}
                          </Link>
                          {/* #714: 賞味期限切れは安全性の問題ではないため、消費期限切れ
                              （または区別未設定）と見分けられるよう注記する */}
                          {item.expiry_type === "best_before" && (
                            <span className="ml-2 text-xs text-yellow-700">
                              {t("urgentBannerBestBeforeNote")}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <p className="mb-2 font-medium">{t("expiryStatus.expiring-soon")}</p>
                  {expiringSoonItems.length === 0 ? (
                    <p className="text-xs text-yellow-700">
                      {t("urgentBannerNoExpiringSoonItems")}
                    </p>
                  ) : (
                    <ul className="list-inside list-disc space-y-2">
                      {expiringSoonItems.map((item) => (
                        <li key={item.id}>
                          <Link
                            className="underline decoration-yellow-800 underline-offset-2 hover:opacity-80"
                            to="/items/$itemId"
                            params={{ itemId: item.id }}
                            search={{ dashboard: detailDashboardSearch }}
                          >
                            {item.name}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </details>
            {urgentItems.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                className="w-full border-yellow-400 bg-yellow-50 text-yellow-800 hover:bg-yellow-100"
                onClick={() => void handleBulkAddToShopping()}
                disabled={isBulkAdding}
              >
                <ShoppingCart className="mr-2 h-4 w-4" />
                {isBulkAdding
                  ? tc("loading")
                  : t("bulkAddToShopping", { count: urgentItems.length })}
              </Button>
            )}
          </div>
        )}

        {/* Recipe suggestions for expiring/expired items (#461) */}
        {urgentCount > 0 && (
          <ExpiryRecipeSuggestions
            isLoading={isRecipeSuggestionsLoading}
            suggestions={recipeSuggestions}
          />
        )}

        {/* Low-stock alert banner */}
        {lowStockItems.length > 0 && (
          <div className="space-y-2 rounded-lg border border-orange-300 bg-orange-50 p-4 text-orange-800">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <p className="text-sm font-medium">
                {t("lowStockBanner", { count: lowStockItems.length })}
              </p>
            </div>
            <details className="rounded-md border border-orange-200 bg-orange-100/50 p-2">
              <summary className="cursor-pointer text-sm font-medium">
                {t("lowStockBannerDetails")}
              </summary>
              <ul className="mt-2 list-inside list-disc space-y-2 text-sm">
                {lowStockItems.map((item) => (
                  <li key={item.id}>
                    <Link
                      className="underline decoration-orange-800 underline-offset-2 hover:opacity-80"
                      to="/items/$itemId"
                      params={{ itemId: item.id }}
                      search={{ dashboard: detailDashboardSearch }}
                    >
                      {item.name} ({item.units} / {item.minimum_stock})
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          </div>
        )}

        {/* Consumption-pace forecast banner (#392) */}
        {forecastAlertItems.length > 0 && (
          <div className="space-y-2 rounded-lg border border-blue-300 bg-blue-50 p-4 text-blue-800">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <p className="text-sm font-medium">
                {t("forecastAlertBanner", { count: forecastAlertItems.length })}
              </p>
            </div>
            <details className="rounded-md border border-blue-200 bg-blue-100/50 p-2">
              <summary className="cursor-pointer text-sm font-medium">
                {t("forecastAlertBannerDetails")}
              </summary>
              <ul className="mt-2 list-inside list-disc space-y-2 text-sm">
                {forecastAlertItems.map(({ forecastAlert, item }) => (
                  <li key={item.id}>
                    <Link
                      className="underline decoration-blue-800 underline-offset-2 hover:opacity-80"
                      to="/items/$itemId"
                      params={{ itemId: item.id }}
                      search={{ dashboard: detailDashboardSearch }}
                    >
                      {t("forecastAlertItemLine", {
                        name: item.name,
                        days: forecastAlert.predictedRemainingDays,
                      })}
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          </div>
        )}

        {/* 棚卸し（在庫確認）未確認アラート (#375) */}
        {unverifiedItems.length > 0 && (
          <div className="space-y-2 rounded-lg border border-blue-300 bg-blue-50 p-4 text-blue-800">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <p className="text-sm font-medium">
                {t("stocktakeBanner", { count: unverifiedItems.length })}
              </p>
            </div>
            <details className="rounded-md border border-blue-200 bg-blue-100/50 p-2">
              <summary className="cursor-pointer text-sm font-medium">
                {t("stocktakeBannerDetails")}
              </summary>
              <ul className="mt-2 list-inside list-disc space-y-2 text-sm">
                {unverifiedItems.map((item) => (
                  <li key={item.id}>
                    <Link
                      className="underline decoration-blue-800 underline-offset-2 hover:opacity-80"
                      to="/items/$itemId"
                      params={{ itemId: item.id }}
                      search={{ dashboard: detailDashboardSearch }}
                    >
                      {item.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          </div>
        )}

        {/* JSONエクスポート（唯一のバックアップ導線）の未実行リマインダー (#815) */}
        {showBackupExportReminder && (
          <div className="space-y-2 rounded-lg border border-blue-300 bg-blue-50 p-4 text-blue-800">
            <div className="flex items-center gap-2">
              <Download className="h-5 w-5 shrink-0" />
              <p className="text-sm font-medium">{t("backupExportReminderBanner")}</p>
            </div>
            <details className="rounded-md border border-blue-200 bg-blue-100/50 p-2">
              <summary className="cursor-pointer text-sm font-medium">
                {t("backupExportReminderBannerDetails")}
              </summary>
              <Link
                className="mt-2 inline-block text-sm underline decoration-blue-800 underline-offset-2 hover:opacity-80"
                to="/settings"
              >
                {t("backupExportReminderBannerCta")}
              </Link>
            </details>
          </div>
        )}
      </DashboardNotificationCenter>

      {/* 種別タブ（すべて / 食料品 / 日用品, docs/specs/features/item-type.md） */}
      <ItemTypeTabs value={itemTypeTab} counts={itemTypeCounts} onChange={setItemTypeTab} />

      <div
        id={itemTypeTabPanelId(itemTypeTab)}
        role="tabpanel"
        aria-labelledby={itemTypeTabId(itemTypeTab)}
        tabIndex={0}
        className="space-y-4"
      >
        {/* Search */}
        <div className="flex gap-2">
          <SearchInput
            value={search}
            placeholder={t("searchPlaceholder")}
            onDebouncedChange={setSearch}
          />
          <Button
            variant={showFilters ? "default" : "outline"}
            size="icon"
            onClick={() => setShowFilters((v) => !v)}
            aria-label={tc("filter")}
          >
            <SlidersHorizontal className="h-4 w-4" />
          </Button>
          <ViewModeToggle value={viewMode} onChange={setViewMode} />
        </div>

        {/* Quick filter chips */}
        {(expiredCount > 0 || expiringSoonCount > 0) && (
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => setExpiryFilter("")}
              aria-pressed={!expiryFilter || expiryFilter === "all"}
              className={`rounded-full border px-4 py-2 text-xs font-medium transition-colors ${
                !expiryFilter || expiryFilter === "all"
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-background text-foreground hover:bg-muted"
              }`}
            >
              {t("quickFilterAll")} ({typeFiltered.length})
            </button>
            {expiredCount > 0 && (
              <button
                onClick={() => setExpiryFilter(expiryFilter === "expired" ? "" : "expired")}
                aria-pressed={expiryFilter === "expired"}
                className={`rounded-full border px-4 py-2 text-xs font-medium transition-colors ${
                  expiryFilter === "expired"
                    ? "border-destructive bg-destructive text-destructive-foreground"
                    : "border-destructive/30 bg-destructive/10 text-destructive hover:bg-destructive/20"
                }`}
              >
                {t("expiryStatus.expired")} ({expiredCount})
              </button>
            )}
            {expiringSoonCount > 0 && (
              <button
                onClick={() =>
                  setExpiryFilter(expiryFilter === "expiring-soon" ? "" : "expiring-soon")
                }
                aria-pressed={expiryFilter === "expiring-soon"}
                className={`rounded-full border px-4 py-2 text-xs font-medium transition-colors ${
                  expiryFilter === "expiring-soon"
                    ? "border-yellow-600 bg-yellow-500 text-black"
                    : "border-yellow-400/50 bg-yellow-50 text-yellow-700 hover:bg-yellow-100"
                }`}
              >
                {t("expiryStatus.expiring-soon")} ({expiringSoonCount})
              </button>
            )}
          </div>
        )}

        {/* Filter panel */}
        {showFilters && (
          <div className="space-y-4 rounded-lg border p-4">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div>
                <label
                  htmlFor={categoryFilterId}
                  className="mb-2 block text-xs text-muted-foreground"
                >
                  {t("filterByCategory")}
                </label>
                <Select
                  id={categoryFilterId}
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                >
                  <option value="">{tc("all")}</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <label
                  htmlFor={locationFilterId}
                  className="mb-2 block text-xs text-muted-foreground"
                >
                  {t("filterByLocation")}
                </label>
                <Select
                  id={locationFilterId}
                  value={locationId}
                  onChange={(e) => setLocationId(e.target.value)}
                >
                  <option value="">{tc("all")}</option>
                  {locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </Select>
              </div>
              {/* 日用品タブでは期限が常に「なし」扱いになり絞り込みが意味を持たないため
                  出し分ける (#998) */}
              {itemTypeTab !== "daily_goods" && (
                <div>
                  <label
                    htmlFor={expiryFilterId}
                    className="mb-2 block text-xs text-muted-foreground"
                  >
                    {t("filterByExpiry")}
                  </label>
                  <Select
                    id={expiryFilterId}
                    value={expiryFilter}
                    onChange={(e) => setExpiryFilter(e.target.value)}
                  >
                    <option value="">{tc("all")}</option>
                    <option value="expired">{t("expiryStatus.expired")}</option>
                    <option value="expiring-soon">{t("expiryStatus.expiring-soon")}</option>
                    <option value="ok">{t("expiryStatus.ok")}</option>
                    <option value="unknown">{t("expiryStatus.unknown")}</option>
                  </Select>
                </div>
              )}
              <div>
                <label htmlFor={sortFilterId} className="mb-2 block text-xs text-muted-foreground">
                  {tc("sort")}
                </label>
                <Select
                  id={sortFilterId}
                  value={effectiveSort}
                  onChange={(e) => {
                    const v = e.target.value as ItemSortKey;
                    setSort(v);
                    safeSetItem("dashboard.sort", v);
                  }}
                >
                  <option value="created_at">{t("sortByCreatedAt")}</option>
                  {/* 日用品タブでは期限順ソートが意味を持たないため出し分ける (#998) */}
                  {itemTypeTab !== "daily_goods" && (
                    <option value="expiry_date">{t("sortByExpiry")}</option>
                  )}
                  <option value="purchase_date">{t("sortByPurchaseDate")}</option>
                </Select>
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={hideEmpty}
                onChange={(e) => {
                  setHideEmpty(e.target.checked);
                  safeSetItem("dashboard.hideEmpty", String(e.target.checked));
                }}
                className="rounded"
              />
              {t("hideEmpty")}
            </label>
          </div>
        )}

        {/* Loading / Error / Content */}
        {isLoading ? (
          <ItemListSkeleton variant={viewMode} />
        ) : isLoadingError ? (
          <div className="rounded-lg border border-destructive p-4 text-sm text-destructive">
            {t("loadError")}
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center text-muted-foreground">
            {allItems.length === 0 ? (
              <>
                <p className="text-lg font-medium">{t("noItems")}</p>
                <p className="mt-2 text-sm">{t("firstAddHint")}</p>
                <Link to="/items/new" className="mt-4">
                  <Button>
                    <Plus className="mr-2 h-4 w-4" />
                    {t("addItem")}
                  </Button>
                </Link>
              </>
            ) : (
              <p className="text-lg font-medium">{t("noMatchingItems")}</p>
            )}
          </div>
        ) : (
          <>
            {viewMode === "grid" ? (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                {visibleItems.map((item) => (
                  <ItemCard
                    key={item.id}
                    item={item}
                    dashboardSearch={detailDashboardSearch}
                    categoryName={item.category_id ? categoryMap[item.category_id] : undefined}
                    locationName={
                      item.storage_location_id ? locationMap[item.storage_location_id] : undefined
                    }
                    warningDays={warningDays}
                    openedAlertThresholdDays={resolveOpenedAlertThresholdDays(
                      item,
                      item.category_id ? categoryById[item.category_id] : null,
                    )}
                    isQuickConsuming={quickConsumingId === item.id}
                    quickConsumeDisabled={quickConsumingId !== null && quickConsumingId !== item.id}
                    onQuickConsume={(i) => {
                      void handleQuickConsume(i);
                    }}
                    onQuickMemo={(i) => setMemoItem(i)}
                    imageUrl={item.image_path ? imageUrlsByPath?.[item.image_path] : undefined}
                    selectionMode={selectionMode}
                    isSelected={selectedIds.has(item.id)}
                    onToggleSelect={(i) => setSelectedIds(toggleId(selectedIds, i.id))}
                  />
                ))}
              </div>
            ) : (
              <div className="space-y-2">
                {visibleItems.map((item) => (
                  <ItemListRow
                    key={item.id}
                    item={item}
                    dashboardSearch={detailDashboardSearch}
                    warningDays={warningDays}
                    openedAlertThresholdDays={resolveOpenedAlertThresholdDays(
                      item,
                      item.category_id ? categoryById[item.category_id] : null,
                    )}
                    isQuickConsuming={quickConsumingId === item.id}
                    quickConsumeDisabled={quickConsumingId !== null && quickConsumingId !== item.id}
                    onQuickConsume={(i) => {
                      void handleQuickConsume(i);
                    }}
                    onQuickMemo={(i) => setMemoItem(i)}
                    selectionMode={selectionMode}
                    isSelected={selectedIds.has(item.id)}
                    onToggleSelect={(i) => setSelectedIds(toggleId(selectedIds, i.id))}
                  />
                ))}
              </div>
            )}
            <div ref={sentinelRef} className="h-1" />
          </>
        )}
      </div>

      {/* Bulk operation bar & dialogs (#359) */}
      {selectionMode && (
        <BulkActionBar
          selectedCount={selectedIds.size}
          disabled={bulkAction.isPending}
          onChangeLocation={() => setBulkMoveDialog("location")}
          onChangeCategory={() => setBulkMoveDialog("category")}
          onConsume={() => setBulkConfirm("consume")}
          onDelete={() => setBulkConfirm("delete")}
        />
      )}

      <BulkMoveDialog
        open={bulkMoveDialog === "location"}
        title={t("bulkChangeLocation")}
        noneLabel={t("bulkNoneOption")}
        confirmLabel={tc("save")}
        cancelLabel={tc("cancel")}
        options={locations.map((l) => ({ id: l.id, name: l.name }))}
        isSubmitting={bulkAction.isPending}
        onConfirm={(targetId) => {
          setBulkMoveDialog(null);
          void runBulkAction("updateLocation", targetId);
        }}
        onClose={() => setBulkMoveDialog(null)}
      />
      <BulkMoveDialog
        open={bulkMoveDialog === "category"}
        title={t("bulkChangeCategory")}
        noneLabel={t("bulkNoneOption")}
        confirmLabel={tc("save")}
        cancelLabel={tc("cancel")}
        options={categories.map((c) => ({ id: c.id, name: c.name }))}
        isSubmitting={bulkAction.isPending}
        onConfirm={(targetId) => {
          setBulkMoveDialog(null);
          void runBulkAction("updateCategory", targetId);
        }}
        onClose={() => setBulkMoveDialog(null)}
      />
      <ConfirmDialog
        open={bulkConfirm === "consume"}
        title={t("bulkConsume")}
        message={t("bulkConsumeConfirm", { count: selectedIds.size })}
        confirmLabel={t("bulkConsume")}
        isConfirming={bulkAction.isPending}
        onConfirm={() => {
          setBulkConfirm(null);
          void runBulkAction("consume");
        }}
        onCancel={() => setBulkConfirm(null)}
      />
      <DeletionReasonDialog
        open={bulkConfirm === "delete"}
        title={t("bulkDelete")}
        message={t("bulkDeleteConfirm", { count: selectedIds.size })}
        confirmLabel={tc("delete")}
        isConfirming={bulkAction.isPending}
        onConfirm={(reason) => {
          setBulkConfirm(null);
          void runBulkAction("delete", undefined, reason);
        }}
        onCancel={() => setBulkConfirm(null)}
      />

      <QuickMemoSheet
        open={memoItem !== null}
        itemName={memoItem?.name ?? ""}
        initialNotes={memoItem?.notes ?? ""}
        isSubmitting={updateMemoItem.isPending}
        onSave={handleSaveMemo}
        onClose={() => setMemoItem(null)}
      />
    </PullToRefresh>
  );
};

const isItemSortKey = (value: string | null): value is ItemSortKey =>
  value === "expiry_date" || value === "purchase_date" || value === "created_at";

export const Route = createFileRoute("/_auth/")({
  validateSearch: dashboardSearchSchema,
  component: DashboardPage,
});
