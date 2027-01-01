import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Footprints, LayoutList, Plus, ScanLine, ShoppingCart } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ExpiryBadge } from "@/components/atoms/ExpiryBadge";
import { ShareButton } from "@/components/atoms/ShareButton";
import { VoiceInputButton } from "@/components/atoms/VoiceInputButton";
import { AutocompleteInput } from "@/components/molecules/AutocompleteInput";
import { ConfirmDialog } from "@/components/molecules/ConfirmDialog";
import { CooccurrenceSuggestion } from "@/components/molecules/CooccurrenceSuggestion";
import { OfflineQueuePanel } from "@/components/molecules/OfflineQueuePanel";
import { PullToRefresh } from "@/components/molecules/PullToRefresh";
import { ScanToShoppingDialog } from "@/components/molecules/ScanToShoppingDialog";
import { ShoppingGroupHeader } from "@/components/molecules/ShoppingGroupHeader";
import { ShoppingListSkeleton } from "@/components/molecules/ShoppingListSkeleton";
import { ShoppingRow } from "@/components/molecules/ShoppingRow";
import { BarcodeScanner } from "@/components/organisms/BarcodeScanner";
import {
  type ShoppingModeAlertEntry,
  ShoppingModeView,
} from "@/components/organisms/ShoppingModeView";
import { ShoppingTemplatesPanel } from "@/components/organisms/ShoppingTemplatesPanel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { useBarcodeLookup } from "@/hooks/useBarcodeLookup";
import { useCartCheckOff } from "@/hooks/useCartCheckOff";
import { fetchCurrentHouseholdId, useCurrentHouseholdId } from "@/hooks/useHousehold";
import { downloadExternalImageAsFile, uploadItemImage } from "@/hooks/useItemImage";
import { findActiveItemByBarcode, useItems } from "@/hooks/useItems";
import { useCategories } from "@/hooks/useMasterData";
import { useNameSuggestions } from "@/hooks/useNameSuggestions";
import { useOfflineActionQueue } from "@/hooks/useOfflineActionQueue";
import { usePurchaseHistory } from "@/hooks/usePurchaseHistory";
import { useRovingTabs } from "@/hooks/useRovingTabs";
import {
  QUERY_KEY as SHOPPING_QUERY_KEY,
  restoreShoppingItem,
  useDeleteAllPurchasedItems,
  useDeleteShoppingItem,
  usePurchaseShoppingItem,
  useShoppingList,
  useUpsertShoppingItem,
} from "@/hooks/useShoppingList";
import {
  useApplyShoppingTemplate,
  useDeleteShoppingTemplate,
  useSaveShoppingTemplate,
  useShoppingTemplates,
} from "@/hooks/useShoppingTemplates";
import { useSpeechInput } from "@/hooks/useSpeechInput";
import { useForecastAlerts, useStorePriceComparisons } from "@/hooks/useStats";
import { ITEM_TAGS_KEY, setItemTags } from "@/hooks/useTags";
import { useUndoableAction } from "@/hooks/useUndoableAction";
import { useUserSettings } from "@/hooks/useUserSettings";
import { parseLocalDate } from "@/lib/dateUtils";
import { isImeKeyEvent } from "@/lib/ime";
import {
  type OfflineQueuedAction,
  queuedAddAlertLinkedItemIds,
  queuedPurchaseShoppingItemIds,
} from "@/lib/offlineActionQueue";
import { takePendingPurchaseImage } from "@/lib/offlinePendingPurchaseImage";
import { OfflineError } from "@/lib/requireOnline";
import { safeGetItem, safeSetItem } from "@/lib/safeStorage";
import { buildCooccurrenceSuggestions } from "@/lib/shoppingCooccurrence";
import {
  type CategoryResolver,
  groupShoppingItemsByCategory,
  isShoppingSortKey,
  mergeLowStockAlerts,
  SHOPPING_SORT_KEYS,
  type ShoppingSortKey,
  sortShoppingItems,
} from "@/lib/shoppingView";
import { useToast } from "@/lib/toast-context";
import {
  acceptsPurchaseImage,
  DEFAULT_LOW_STOCK_FORECAST_DAYS,
  dropExpiryForDailyGoods,
  getExpiryStatus,
  type ItemFormValues,
} from "@/types/item";
import type { PurchaseInput, ShoppingItem, ShoppingTemplateWithItems } from "@/types/shopping";

import { PurchaseDialog } from "../components/molecules/PurchaseDialog";

const SORT_STORAGE_KEY = "shopping.sort";
const SHOPPING_MODE_STORAGE_KEY = "shopping.mode";

const sortLabelKey = {
  added: "sortAdded",
  category: "sortCategory",
  name: "sortName",
  priority: "sortPriority",
} as const satisfies Record<ShoppingSortKey, string>;

interface ScanDraft {
  barcode: string;
  defaultName: string;
  matchedExisting: boolean;
  linkedItemId: string | null;
}

type ShoppingTab = "planned" | "purchased";

const SHOPPING_TABS = ["planned", "purchased"] as const satisfies readonly ShoppingTab[];

const tabLabelKey = {
  planned: "statusPlanned",
  purchased: "statusPurchased",
} as const satisfies Record<ShoppingTab, string>;

export const ShoppingPage = () => {
  const { t, i18n } = useTranslation("shopping");
  const { t: tc } = useTranslation("common");
  const { toast } = useToast();
  const qc = useQueryClient();
  // 購入ダイアログ内の ItemForm で選択された画像。購入成功後にアップロードする (#453)
  const pendingPurchaseFileRef = useRef<File | null>(null);
  const pendingPurchaseImageUrlRef = useRef<string | null>(null);
  const scanSeqRef = useRef(0);
  const [tab, setTab] = useState<ShoppingTab>("planned");
  const { tablistProps: shoppingTablistProps, getTabProps: getShoppingTabProps } = useRovingTabs(
    SHOPPING_TABS,
    tab,
    setTab,
  );
  const plannedTabId = useId();
  const purchasedTabId = useId();
  const shoppingTabIds = { planned: plannedTabId, purchased: purchasedTabId } as const;
  const activeShoppingTabId = shoppingTabIds[tab];
  const [addName, setAddName] = useState("");
  const [addNote, setAddNote] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  // #1009: 直前に追加したアイテム名。「一緒に買われることが多いもの」の
  // サジェスト表示のトリガーとして使う（null なら非表示）。
  const [cooccurrenceFor, setCooccurrenceFor] = useState<string | null>(null);
  const [pendingPurchaseId, setPendingPurchaseId] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [showClearPurchased, setShowClearPurchased] = useState(false);
  // 買い物中モードのオフラインキュー（#981）の個別破棄確認（#1021）。誤タップで
  // 未同期の操作を失わないよう、破棄には確認ダイアログを挟む。
  const [discardQueueAction, setDiscardQueueAction] = useState<OfflineQueuedAction | null>(null);
  const [showTemplates, setShowTemplates] = useState(false);
  const [applyingTemplateId, setApplyingTemplateId] = useState<string | null>(null);
  const [sort, setSort] = useState<ShoppingSortKey>(() => {
    const saved = safeGetItem(SORT_STORAGE_KEY);
    return saved && isShoppingSortKey(saved) ? saved : "added";
  });
  // 買い物中モード（#926）: 買い物リスト・低在庫・期限間近を1画面に統合表示する。
  // トグル状態は端末に記憶しておき、次回訪問時も同じ表示で開く。
  const [shoppingMode, setShoppingMode] = useState(
    () => safeGetItem(SHOPPING_MODE_STORAGE_KEY) === "1",
  );
  const [addingAlertId, setAddingAlertId] = useState<string | null>(null);
  const [showScanner, setShowScanner] = useState(false);
  const [scanDraft, setScanDraft] = useState<ScanDraft | null>(null);
  const [isLooking, setIsLooking] = useState(false);
  const speechInput = useSpeechInput((transcript) => setAddName(transcript));

  const {
    data: items = [],
    isLoading,
    isLoadingError: itemsListIsError,
    refetch: refetchShoppingList,
  } = useShoppingList(tab);
  const {
    data: plannedItems = [],
    isLoading: plannedItemsLoading,
    isLoadingError: plannedItemsIsError,
    refetch: refetchPlannedItems,
  } = useShoppingList("planned");
  const { data: templates = [] } = useShoppingTemplates();
  // #1009: 「一緒に買われることが多いもの」レコメンドの計算元データ。
  const { data: archivedPurchases = [] } = usePurchaseHistory();
  const {
    data: inventoryItems = [],
    isLoading: inventoryItemsLoading,
    isLoadingError: inventoryItemsIsError,
    refetch: refetchInventoryItems,
  } = useItems();
  const {
    data: categories = [],
    isLoading: categoriesLoading,
    isLoadingError: categoriesIsError,
    refetch: refetchCategories,
  } = useCategories();
  // #1094: 買い物リスト画面はLoading/Empty/Content止まりで、フェッチ失敗（isError）を
  // どこにも反映していなかった。取得元別に検知し、タブ表示・買い物中モードそれぞれで
  // エラーカード + 再試行導線を出す（_auth.stats.tsx と同じパターン）。
  // #1558: 裏での再取得だけが失敗したときは、取得済みの一覧を出し続ける（isLoadingError）。
  const shoppingTabIsError = itemsListIsError || inventoryItemsIsError || categoriesIsError;
  const shoppingModeIsError = plannedItemsIsError || inventoryItemsIsError || categoriesIsError;
  const retryShoppingTab = () => {
    void refetchShoppingList();
    void refetchInventoryItems();
    void refetchCategories();
  };
  const refreshShopping = () =>
    shoppingMode
      ? Promise.all([refetchPlannedItems(), refetchInventoryItems(), refetchCategories()])
      : Promise.all([refetchShoppingList(), refetchInventoryItems(), refetchCategories()]);
  const retryShoppingMode = () => {
    void refetchPlannedItems();
    void refetchInventoryItems();
    void refetchCategories();
  };
  const { data: userSettings } = useUserSettings();
  const upsert = useUpsertShoppingItem();
  const nameSuggestions = useNameSuggestions({ enabled: showAdd });
  const deleteItem = useDeleteShoppingItem();
  const purchase = usePurchaseShoppingItem();
  const queuedPurchase = usePurchaseShoppingItem({ suppressQueueableErrorToast: true });
  const queuedUpsert = useUpsertShoppingItem({
    suppressQueueableErrorToast: true,
    fromAlert: true,
  });
  const isPurchasePending = purchase.isPending || queuedPurchase.isPending;
  const { data: currentHouseholdId } = useCurrentHouseholdId();
  const clearPurchased = useDeleteAllPurchasedItems();
  const saveTemplate = useSaveShoppingTemplate();
  const deleteTemplate = useDeleteShoppingTemplate();
  const applyTemplate = useApplyShoppingTemplate();
  const { lookup, error: lookupError } = useBarcodeLookup();
  // 「カートに入れた」軽量チェックオフ（#983）。端末内 localStorage のみで管理し、
  // 購入確定・削除されたアイテムのチェック状態は下の handlePurchase / handleDelete で消す。
  const cartCheckOff = useCartCheckOff();
  // 既存アイテムへ統合した場合のみ、ダイアログで編集されたタグを反映する。
  // タグの保存失敗で購入自体を失敗扱いにしないよう、警告トーストに留める。
  const saveMergedTags = async (itemId: string, input: PurchaseInput) => {
    if (!input.applyMergeFields || !input.tagIds) return;
    try {
      await setItemTags(itemId, input.tagIds);
      await qc.invalidateQueries({ queryKey: ITEM_TAGS_KEY });
    } catch (err) {
      toast(
        err instanceof OfflineError ? t("common:offlineError") : t("common:unknownError"),
        err instanceof OfflineError ? "error" : "warning",
      );
    }
  };
  // 買い物中モードのオフライン耐性強化（#981）。「購入確定」「アラートから買い物リストへ
  // 追加」の2アクションだけをオフライン対応でラップする（docs/specs/features/pwa.md の
  // 「編集系はオフライン時にエラー表示で抑止」という既存方針に対する、この画面だけの例外）。
  // 渡す関数はキュー専用の purchase/upsert mutation の mutateAsync（クエリ無効化と、
  // キューに積まれないエラーのトーストはそのまま活きる）。#1402: 通信できなかった
  // エラーはキューに積んで「あとで送る」と伝えるため、mutation 側のエラートーストは
  // 出さない（「通信に失敗しました」と「端末に保存しました」が同時に出ないように）。
  const offlineQueue = useOfflineActionQueue({
    householdId: currentHouseholdId ?? null,
    getCurrentHouseholdId: fetchCurrentHouseholdId,
    purchase: queuedPurchase.mutateAsync,
    addAlert: queuedUpsert.mutateAsync,
    // #1020: キューに積まれた購入確定が再接続後にリプレイ成功した直後、保存しておいた
    // 画像（あれば）を取り出してアップロードする。handlePurchase 内のオンライン即時
    // 購入時の画像アップロード（#453）と同じガード・エラーハンドリングを踏襲する。
    afterPurchaseReplayed: async (result, actionId, input) => {
      if (result._alreadyPurchased) toast(t("purchaseAlreadyDone"), "warning");
      else await saveMergedTags(result.id, input);
      const file = await takePendingPurchaseImage(actionId);
      if (!file || !acceptsPurchaseImage(result)) return;
      try {
        await uploadItemImage({
          itemId: result.id,
          file,
          oldImagePath: result._previousImagePath,
          queryClient: qc,
        });
        await qc.invalidateQueries({ queryKey: ["items"] });
      } catch (err) {
        toast(
          err instanceof OfflineError ? t("common:offlineError") : t("items:imageUploadFailed"),
          err instanceof OfflineError ? "error" : "warning",
        );
      }
    },
  });

  // Undo restores the server-captured row, preserving the original creator (#1384).
  const deleteUndo = useUndoableAction<ShoppingItem>({
    durationMs: 6000,
    message: () => t("deleteSuccess"),
    undoLabel: t("common:undo"),
    onUndo: async (_id, item) => {
      try {
        await restoreShoppingItem(item);
        await qc.invalidateQueries({ queryKey: [SHOPPING_QUERY_KEY] });
        toast(t("common:undoSuccess"), "success");
      } catch (err) {
        toast(
          err instanceof OfflineError ? t("common:offlineError") : t("common:unknownError"),
          "error",
        );
        throw err;
      }
    },
  });

  const isAddingRef = useRef(false);
  const handleAdd = async () => {
    const name = addName.trim();
    // Enter の連打で同じ商品を二重に足さない（isPending は再描画まで変わらないため ref で見る）
    if (!name || isAddingRef.current) return;
    isAddingRef.current = true;
    try {
      await upsert.mutateAsync({ name, note: addNote || null });
      toast(t("addSuccess"), "success");
      setAddName("");
      setAddNote("");
      setShowAdd(false);
      // #1009: 追加成功をトリガに「一緒に買われることが多いもの」を提示する。
      setCooccurrenceFor(name);
    } catch {
      // Error toast is handled by useUpsertShoppingItem.onError
    } finally {
      isAddingRef.current = false;
    }
  };

  // #1009: サジェストチップのワンタップ追加。フォームの入力状態は変更せず、
  // 成功時のみ提示していた行を消す（同じサジェストへの連続タップを防ぐ）。
  // handleAdd と同様、失敗時は状態を変更せずチップを残してリトライできるようにする
  // （エラートーストは useUpsertShoppingItem.onError が表示する）。
  const handleAddSuggested = async (name: string) => {
    if (isAddingRef.current) return;
    isAddingRef.current = true;
    try {
      await upsert.mutateAsync({ name, note: null });
      toast(t("addSuccess"), "success");
      setCooccurrenceFor(null);
    } catch {
      // Error toast is handled by useUpsertShoppingItem.onError
    } finally {
      isAddingRef.current = false;
    }
  };

  const handleDelete = async () => {
    if (!deleteId) return;
    // Snapshot the full row before it's deleted so a later Undo can
    // re-insert it exactly (#478). Falls back to the "planned" list too,
    // since the delete confirm dialog can be triggered from either tab.
    const target =
      items.find((i) => i.id === deleteId) ?? plannedItems.find((i) => i.id === deleteId);
    try {
      await deleteItem.mutateAsync(deleteId);
      setDeleteId(null);
      // 削除されたアイテムの「カートに入れた」チェック状態も消す（#983）
      cartCheckOff.clear(deleteId);
      // Success toast (with an Undo action) is shown by deleteUndo.start
      // when we have a snapshot to restore from; otherwise fall back to a
      // plain success toast.
      if (target) {
        deleteUndo.start(target.id, target);
      } else {
        toast(t("deleteSuccess"), "success");
      }
    } catch {
      // Error toast is handled by useDeleteShoppingItem.onError
    }
  };

  const handleClearPurchased = async () => {
    try {
      await clearPurchased.mutateAsync();
      setShowClearPurchased(false);
      toast(t("clearPurchasedSuccess"), "success");
    } catch {
      // Error toast is handled by useDeleteAllPurchasedItems.onError
    }
  };

  // #1021: 買い物中モードのオフラインキューに残っている未同期アクションの手動破棄。
  // 確認ダイアログでの確定後に呼ばれる。同期はせず、そのアクションの内容は失われる。
  const handleDiscardQueueAction = () => {
    if (!discardQueueAction) return;
    offlineQueue.discardQueuedAction(discardQueueAction.id);
    setDiscardQueueAction(null);
  };

  const handleEdit = async (
    id: string,
    data: { name: string; desiredUnits: number; note: string | null },
  ) => {
    setSavingId(id);
    try {
      await upsert.mutateAsync({
        id,
        name: data.name,
        desired_units: data.desiredUnits,
        note: data.note,
      });
      setEditId(null);
      toast(t("editSuccess"), "success");
    } catch {
      // Error toast is handled by useUpsertShoppingItem.onError
    } finally {
      setSavingId(null);
    }
  };

  const clearPendingPurchaseImage = () => {
    pendingPurchaseFileRef.current = null;
    pendingPurchaseImageUrlRef.current = null;
  };

  const handlePurchase = async (
    values: ItemFormValues,
    applyMergeFields: boolean,
    tagIds?: string[],
  ) => {
    if (!pendingPurchaseId) return;
    const id = pendingPurchaseId;
    const purchaseInput = {
      shoppingItemId: id,
      itemValues: values,
      applyMergeFields,
      tagIds,
      linkedItemId: plannedItems.find((row) => row.id === id)?.linked_item_id ?? null,
    };
    // #1020: キューへ積む場合、ダイアログで選択・撮影されたローカル画像（あれば）は
    // 一緒にIndexedDBへ保存してリプレイ後にアップロードする。バーコード提案画像等の
    // 外部URLはオフラインでは取得できないため対象外（下のトースト分岐で明示的に警告する）。
    const pendingFileForQueue = pendingPurchaseFileRef.current;
    const hasUnsyncableImageUrl = !pendingFileForQueue && !!pendingPurchaseImageUrlRef.current;
    try {
      // #981: 買い物中モードからの購入確定はオフライン時にローカルキューへ積み、再接続時に
      // 自動でリプレイする（店内・電波の弱い場所での利用を想定したこの画面だけの例外、
      // docs/specs/features/pwa.md）。通常のリストタブ（買い物中モードではない）からの
      // 購入確定は従来通り requireOnline() の OfflineError で即座に失敗させる。
      const outcome = shoppingMode
        ? await offlineQueue.queuePurchase(purchaseInput, pendingFileForQueue)
        : { status: "sent" as const, result: await purchase.mutateAsync(purchaseInput) };

      if (outcome.status === "queued") {
        clearPendingPurchaseImage();
        setPendingPurchaseId(null);
        // 購入確定されたアイテムの「カートに入れた」チェック状態も消す（#983）
        cartCheckOff.clear(id);
        toast(
          hasUnsyncableImageUrl
            ? t("offlineQueuedPurchaseImageNotSynced")
            : t("offlineQueuedPurchase"),
          hasUnsyncableImageUrl ? "warning" : "default",
        );
        return;
      }
      if (outcome.status === "blocked") {
        toast(t("offlineQueueHouseholdUnavailable"), "error");
        return;
      }
      const newItem = outcome.result;

      if (!newItem._alreadyPurchased) await saveMergedTags(newItem.id, purchaseInput);

      // 購入で作成したアイテムに、ダイアログで選択された画像をアップロードする (#453)。
      // NewItemPage と同じく、アイテム作成後に itemId 指定で uploadItemImage する。
      // 既存アイテムへのスタック(_stacked)・復活(_revived)時はアップロードしない。既存アイテムの
      // 画像を選択画像で上書きしてしまうため（NewItemPage.tsx と同じガード、#650）。
      // ただし、今の画像をダイアログに表示していた場合は、選んだ画像に差し替える（#1559）。
      const pendingFile = pendingPurchaseFileRef.current;
      // 商品情報から自動で付く画像では、今の写真を置き換えない。
      const keepsCurrentImage = newItem._prefilled === true && !!values.image_path;
      const pendingImageUrl = keepsCurrentImage ? null : pendingPurchaseImageUrlRef.current;
      if ((pendingFile || pendingImageUrl) && acceptsPurchaseImage(newItem)) {
        try {
          const file =
            pendingFile ??
            (pendingImageUrl ? await downloadExternalImageAsFile(pendingImageUrl) : null);
          if (file) {
            await uploadItemImage({
              itemId: newItem.id,
              file,
              oldImagePath: newItem._previousImagePath,
              queryClient: qc,
            });
            await qc.invalidateQueries({ queryKey: ["items"] });
          }
        } catch (err) {
          toast(
            err instanceof OfflineError ? t("common:offlineError") : t("items:imageUploadFailed"),
            err instanceof OfflineError ? "error" : "warning",
          );
        }
      }

      clearPendingPurchaseImage();
      setPendingPurchaseId(null);
      // 購入確定されたアイテムの「カートに入れた」チェック状態も消す（#983）
      cartCheckOff.clear(id);
      if (newItem._alreadyPurchased) toast(t("purchaseAlreadyDone"), "warning");
      else toast(t("purchaseSuccess"), "success");
    } catch {
      // Error toast is handled by usePurchaseShoppingItem.onError
    }
  };

  const handleApplyTemplate = async (template: ShoppingTemplateWithItems) => {
    setApplyingTemplateId(template.id);
    try {
      const result = await applyTemplate.mutateAsync(template);
      if (result.added === 0) {
        toast(t("templateAllExisting"), "success");
      } else {
        toast(t("templateApplied", { added: result.added, skipped: result.skipped }), "success");
      }
    } catch {
      // Error toast is handled by useApplyShoppingTemplate.onError
    } finally {
      setApplyingTemplateId(null);
    }
  };

  const handleSaveTemplate = async (input: {
    id?: string;
    name: string;
    items: { name: string; desired_units: number }[];
  }) => {
    // 失敗時は例外を伝播させ、パネル側でエディタを閉じずに入力内容を保持できるようにする (#521)。
    // エラートーストは useSaveShoppingTemplate.onError が表示する。
    await saveTemplate.mutateAsync(input);
    toast(t("templateSaved"), "success");
  };

  const handleDeleteTemplate = async (id: string) => {
    try {
      await deleteTemplate.mutateAsync(id);
      toast(t("templateDeleted"), "success");
    } catch {
      // Error toast is handled by useDeleteShoppingTemplate.onError
    }
  };

  const handleSortChange = (value: ShoppingSortKey) => {
    setSort(value);
    safeSetItem(SORT_STORAGE_KEY, value);
  };

  const handleToggleShoppingMode = () => {
    const next = !shoppingMode;
    setShoppingMode(next);
    safeSetItem(SHOPPING_MODE_STORAGE_KEY, next ? "1" : "0");
  };

  const handleAddAlertToList = async (entry: ShoppingModeAlertEntry) => {
    setAddingAlertId(entry.id);
    try {
      // #981: 買い物中モードの低在庫/期限間近アラートから買い物リストへの追加は、
      // オフライン時はローカルキューへ積み、再接続時に自動でリプレイする
      // （docs/specs/features/pwa.md の既存方針に対するこの画面だけの例外）。
      const outcome = await offlineQueue.queueAddAlert({
        name: entry.name,
        linked_item_id: entry.id,
      });
      if (outcome.status === "queued") {
        toast(t("offlineQueuedAddAlert"), "default");
      } else if (outcome.status === "blocked") {
        toast(t("offlineQueueHouseholdUnavailable"), "error");
      } else {
        toast(t("restockSuccess"), "success");
      }
    } catch {
      // Error toast is handled by useUpsertShoppingItem.onError
    } finally {
      setAddingAlertId(null);
    }
  };

  // バーコードスキャン → 在庫一致 or バーコードAPIで商品名を解決し、確認ダイアログを開く
  const handleScan = async (barcode: string) => {
    // 照合中に閉じた・次のスキャンを始めたときは、古い照合結果を捨てる（#1475）
    const seq = ++scanSeqRef.current;
    const isStale = () => seq !== scanSeqRef.current;
    setShowScanner(false);
    setIsLooking(true);
    setScanDraft({ barcode, defaultName: "", matchedExisting: false, linkedItemId: null });
    try {
      const existing = await findActiveItemByBarcode(barcode);
      if (isStale()) return;
      if (existing) {
        setScanDraft({
          barcode,
          defaultName: existing.name,
          matchedExisting: true,
          linkedItemId: existing.id,
        });
        return;
      }
      const result = await lookup(barcode);
      if (isStale()) return;
      setScanDraft({
        barcode,
        defaultName: result.product?.name ?? "",
        matchedExisting: false,
        linkedItemId: null,
      });
    } catch {
      if (isStale()) return;
      setScanDraft({ barcode, defaultName: "", matchedExisting: false, linkedItemId: null });
    } finally {
      if (!isStale()) setIsLooking(false);
    }
  };

  const handleScanConfirm = async (name: string) => {
    if (!scanDraft) return;
    try {
      await upsert.mutateAsync({ name, linked_item_id: scanDraft.linkedItemId });
      setScanDraft(null);
      toast(t("addSuccess"), "success");
    } catch {
      // Error toast is handled by useUpsertShoppingItem.onError
    }
  };

  // #830: 購入ダイアログを開いている対象の shopping_list_items 行（名前・
  // linked_item_id の参照に使う）
  const pendingPurchaseShoppingItem = plannedItems.find((i) => i.id === pendingPurchaseId);
  // #830 / #879セルフレビュー: linked_item_id で既存アイテムへ統合されることが
  // 事前に分かる場合のみ、フォームに既存値を初期表示する。inventoryItems は
  // アクティブなアイテムのみを保持している（ソフトデリート済みへの復活統合は
  // このページで未取得のため対象外、この場合はフォームは従来通り空欄で始まる）。
  // バーコード一致による統合は購入完了時にしか判明しないため同様に対象外。
  // この値が non-null のときだけ items 側の update へフォーム入力を反映する
  // (`applyMergeFields`)。プリフィルされていないパスで反映すると、空欄を
  // そのまま書き込んで既存のカテゴリ/保管場所/メモ等を消してしまうため。
  const pendingPurchaseExistingItem = pendingPurchaseShoppingItem?.linked_item_id
    ? (inventoryItems.find((i) => i.id === pendingPurchaseShoppingItem.linked_item_id) ?? null)
    : null;

  // linked_item_id → カテゴリを解決するためのマップを構築する
  const itemCategoryIdMap = new Map(inventoryItems.map((i) => [i.id, i.category_id ?? null]));
  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  // linked_item_id → 最安店舗（#697の集計を再利用、#854）。stores は安い順に
  // ソート済みのため先頭が最安値。
  const { data: storePriceComparisons = [] } = useStorePriceComparisons();
  const cheapestStoreByItemId = new Map(
    storePriceComparisons
      .filter((c) => c.stores.length > 0)
      .map((c) => [c.itemId, c.stores[0]] as const),
  );
  const resolveCheapestStore = (shoppingItem: ShoppingItem) =>
    shoppingItem.linked_item_id
      ? (cheapestStoreByItemId.get(shoppingItem.linked_item_id) ?? null)
      : null;
  const resolveCategory: CategoryResolver = (shoppingItem) => {
    if (!shoppingItem.linked_item_id) return null;
    const categoryId = itemCategoryIdMap.get(shoppingItem.linked_item_id);
    if (!categoryId) return null;
    const category = categoryMap.get(categoryId);
    if (!category) return null;
    return {
      id: category.id,
      name: category.name,
      color: category.color ?? null,
      sortOrder: category.sort_order ?? 0,
    };
  };

  const sortedItems = sortShoppingItems(items, sort, resolveCategory);
  const groups = sort === "category" ? groupShoppingItemsByCategory(items, resolveCategory) : null;
  // 買い物中モード（#1008）: 店内で行ったり来たりしないよう、カテゴリの表示順
  // （お店の売り場順）でリストを並べる。通常タブのソート設定（sort state）とは
  // 独立して、常にカテゴリ順を使う（この画面は編集操作を持たずソートUIも無い）。
  // #1379: 購入確定を送信待ちにした行は、オンラインで購入したときと同じく一覧から外す
  // （送信待ちの内容は OfflineQueuePanel に出る）。残すと再び購入確定を押せてしまう。
  const queuedPurchaseIds = queuedPurchaseShoppingItemIds(offlineQueue.queuedActions);
  const shoppingModePlannedItems = sortShoppingItems(
    plannedItems.filter((item) => !queuedPurchaseIds.has(item.id)),
    "category",
    resolveCategory,
  );

  // #1009: 直前に追加したアイテムと同じ「購入完了」バッチで一緒にアーカイブされてきた
  // 商品名の頻度を集計する。既にリストにあるものは除外する。件数が少なくコストも低いため
  // メモ化はしない。
  const cooccurrenceSuggestions = cooccurrenceFor
    ? buildCooccurrenceSuggestions(
        archivedPurchases,
        cooccurrenceFor,
        plannedItems.map((item) => item.name),
      )
    : [];

  // 買い物中モード（#926）: ダッシュボード（`_auth.index.tsx`）と同じ算出ロジックを
  // 再利用する。minimum_stock ベースのアラートは既に取得済みの inventoryItems から
  // 算出するため新規フェッチはないが、消費ペース予測（#392）は consumption_logs の
  // 追加フェッチを伴うため、買い物中モード表示時のみ取得する。日用品は期限を扱わない
  // (`dropExpiryForDailyGoods`, #937) ため、期限間近セクションには出さない。
  const warningDays = userSettings?.expiry_warning_days;
  const inventoryItemsForMode = dropExpiryForDailyGoods(
    inventoryItems,
    Object.fromEntries(categories.map((c) => [c.id, c])),
  );
  const minimumStockAlerts: ShoppingModeAlertEntry[] = inventoryItemsForMode
    .filter(
      (item) =>
        item.minimum_stock !== null &&
        item.minimum_stock !== undefined &&
        item.units <= item.minimum_stock,
    )
    .map((item) => ({
      id: item.id,
      name: item.name,
      detail: t("shoppingModeLowStockDetail", { units: item.units, minimum: item.minimum_stock }),
    }));
  // 消費ペースからの予測残日数ベースの低在庫アラート（#392）。ダッシュボードと同様、
  // 既に minimum_stock ベースのアラートに載っているアイテムは重複表示しない（#978）。
  const forecastThresholdDays =
    userSettings?.low_stock_forecast_days ?? DEFAULT_LOW_STOCK_FORECAST_DAYS;
  const { alerts: forecastAlerts, isLoading: forecastAlertsLoading } = useForecastAlerts(
    inventoryItems,
    forecastThresholdDays,
    { enabled: shoppingMode },
  );
  const lowStockAlerts: ShoppingModeAlertEntry[] = mergeLowStockAlerts(
    minimumStockAlerts,
    forecastAlerts,
    inventoryItems,
    (item, predictedRemainingDays) => ({
      id: item.id,
      name: item.name,
      detail: t("shoppingModeLowStockForecastDetail", { days: predictedRemainingDays }),
    }),
  );
  const expiringAlerts: ShoppingModeAlertEntry[] = inventoryItemsForMode
    .filter((item) => {
      const status = getExpiryStatus(item.expiry_date, warningDays);
      return (status === "expired" || status === "expiring-soon") && item.units > 0;
    })
    .map((item) => ({
      id: item.id,
      name: item.name,
      detail: item.expiry_date
        ? parseLocalDate(item.expiry_date).toLocaleDateString(i18n.language)
        : undefined,
      badge: (
        <ExpiryBadge
          expiryDate={item.expiry_date}
          warningDays={warningDays}
          expiryType={item.expiry_type}
        />
      ),
    }));
  // #1379: 送信待ちの「追加」も追加済みとして扱い、同じアラートを二重に積ませない。
  const addedAlertItemIds = new Set([
    ...plannedItems.flatMap((item) => (item.linked_item_id ? [item.linked_item_id] : [])),
    ...queuedAddAlertLinkedItemIds(offlineQueue.queuedActions),
  ]);
  // 買い物中モード（#977, #986）: 元データ未取得の間に「確認事項なし」を誤表示しないための
  // ローディング判定。消費ペース予測（#392, #985）の取得は shoppingMode が true の間だけ走るため、
  // shoppingMode が false のときはこの判定に含めない（未取得のまま常時 loading にならないように）。
  const shoppingModeLoading =
    plannedItemsLoading ||
    inventoryItemsLoading ||
    categoriesLoading ||
    (shoppingMode && forecastAlertsLoading);

  const renderRow = (item: ShoppingItem) => (
    <ShoppingRow
      key={item.id}
      id={item.id}
      name={item.name}
      desiredUnits={item.desired_units}
      note={item.note}
      isPurchased={item.status === "purchased"}
      isAutoAdded={item.auto_added}
      cheapestStore={resolveCheapestStore(item)}
      isEditing={editId === item.id}
      isSaving={savingId === item.id}
      swipeEnabled
      onPurchase={
        tab === "planned"
          ? (id) => {
              clearPendingPurchaseImage();
              setPendingPurchaseId(id);
            }
          : undefined
      }
      onDelete={(id) => setDeleteId(id)}
      onEdit={tab === "planned" ? (id) => setEditId(id) : undefined}
      onEditSave={(id, data) => {
        void handleEdit(id, data);
      }}
      onEditCancel={() => setEditId(null)}
    />
  );

  return (
    <PullToRefresh className="space-y-4" onRefresh={refreshShopping}>
      <ConfirmDialog
        open={!!deleteId}
        title={t("common:confirmDeleteTitle")}
        message={t("deleteConfirm")}
        confirmLabel={t("common:delete")}
        isConfirming={deleteItem.isPending}
        onConfirm={() => {
          void handleDelete();
        }}
        onCancel={() => setDeleteId(null)}
      />
      <ConfirmDialog
        open={showClearPurchased}
        title={t("clearPurchasedTitle")}
        message={t("clearPurchasedConfirm")}
        confirmLabel={t("clearPurchasedConfirmLabel")}
        variant="destructive"
        isConfirming={clearPurchased.isPending}
        onConfirm={() => {
          void handleClearPurchased();
        }}
        onCancel={() => setShowClearPurchased(false)}
      />
      <ConfirmDialog
        open={!!discardQueueAction}
        title={t("offlineQueueDiscardConfirmTitle")}
        message={t("offlineQueueDiscardConfirmMessage")}
        confirmLabel={t("offlineQueuePanelDiscard")}
        variant="destructive"
        onConfirm={handleDiscardQueueAction}
        onCancel={() => setDiscardQueueAction(null)}
      />

      {pendingPurchaseId && (
        <PurchaseDialog
          open={!!pendingPurchaseId}
          itemName={pendingPurchaseShoppingItem?.name}
          existingItem={pendingPurchaseExistingItem}
          isLoadingExistingItem={
            !!pendingPurchaseShoppingItem?.linked_item_id && inventoryItemsLoading
          }
          // #1415: 数量の初期値を、買い物リストの行の希望数にする。
          defaultUnits={pendingPurchaseShoppingItem?.desired_units}
          onSubmit={(values, tagIds) => {
            void handlePurchase(values, !!pendingPurchaseExistingItem, tagIds);
          }}
          onClose={() => {
            if (!isPurchasePending) {
              clearPendingPurchaseImage();
              setPendingPurchaseId(null);
            }
          }}
          isSubmitting={isPurchasePending}
          onPendingFileChange={(file) => {
            pendingPurchaseFileRef.current = file;
          }}
          onPendingImageUrlChange={(url) => {
            pendingPurchaseImageUrlRef.current = url;
          }}
        />
      )}

      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <ShoppingCart className="h-6 w-6" />
          <h1 className="text-2xl font-bold">{t("title")}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant={shoppingMode ? "default" : "outline"}
            onClick={handleToggleShoppingMode}
            aria-pressed={shoppingMode}
          >
            <Footprints className="mr-2 h-4 w-4" />
            {t("shoppingMode")}
          </Button>
          {plannedItems.length > 0 && (
            <ShareButton
              title={t("shareShoppingList")}
              text={plannedItems
                .map((item) =>
                  item.desired_units > 1
                    ? `・${item.name} ×${item.desired_units}`
                    : `・${item.name}`,
                )
                .join("\n")}
              label={t("share")}
            />
          )}
          <Button
            size="sm"
            variant={showTemplates ? "default" : "outline"}
            onClick={() => setShowTemplates((v) => !v)}
            aria-expanded={showTemplates}
            aria-controls="shopping-templates-panel"
          >
            <LayoutList className="mr-2 h-4 w-4" />
            {t("templates")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setShowScanner(true)}
            aria-label={t("scanAdd")}
          >
            <ScanLine className="mr-2 h-4 w-4" />
            {t("scanAdd")}
          </Button>
          <Button
            size="sm"
            onClick={() => setShowAdd((v) => !v)}
            aria-expanded={showAdd}
            aria-controls="shopping-add-form"
          >
            <Plus className="mr-2 h-4 w-4" />
            {t("addItem")}
          </Button>
        </div>
      </div>

      {showTemplates && (
        <div id="shopping-templates-panel">
          <ShoppingTemplatesPanel
            templates={templates}
            onApply={(template) => {
              void handleApplyTemplate(template);
            }}
            onSave={handleSaveTemplate}
            onDelete={(id) => {
              void handleDeleteTemplate(id);
            }}
            isSaving={saveTemplate.isPending}
            isDeleting={deleteTemplate.isPending}
            applyingId={applyingTemplateId}
          />
        </div>
      )}

      {showScanner && (
        <BarcodeScanner
          onScan={(barcode) => {
            void handleScan(barcode);
          }}
          onClose={() => setShowScanner(false)}
        />
      )}

      <ScanToShoppingDialog
        open={scanDraft !== null}
        isLooking={isLooking}
        defaultName={scanDraft?.defaultName ?? ""}
        matchedExisting={scanDraft?.matchedExisting ?? false}
        // 在庫一致パスは lookup() を呼ばないため、直前の無関係な検索エラーが
        // フックに残っていても matchedExisting 時は表示しない (#851)
        errorType={scanDraft && !scanDraft.matchedExisting ? lookupError : null}
        isSubmitting={upsert.isPending}
        onConfirm={(name) => {
          void handleScanConfirm(name);
        }}
        onClose={() => {
          scanSeqRef.current += 1;
          setIsLooking(false);
          setScanDraft(null);
        }}
      />

      {/* Add form */}
      {showAdd && (
        <div id="shopping-add-form" className="space-y-4 rounded-lg border p-4">
          <div className="space-y-2">
            <Label htmlFor="add-name">{t("itemName")}</Label>
            <div className="flex gap-2">
              <AutocompleteInput
                id="add-name"
                value={addName}
                onValueChange={setAddName}
                suggestions={nameSuggestions}
                placeholder={t("itemNamePlaceholder")}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !isImeKeyEvent(e)) void handleAdd();
                }}
                autoFocus
              />
              <VoiceInputButton
                isSupported={speechInput.isSupported}
                isListening={speechInput.isListening}
                onStart={speechInput.start}
                label={tc("voiceInput")}
                listeningLabel={tc("voiceInputListening")}
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="add-note">{t("note")}</Label>
            <Input
              id="add-note"
              value={addNote}
              onChange={(e) => setAddNote(e.target.value)}
              placeholder={t("notePlaceholder")}
            />
          </div>
          <div className="flex gap-2">
            <Button
              className="flex-1"
              onClick={() => {
                void handleAdd();
              }}
              disabled={!addName.trim() || upsert.isPending}
            >
              {t("addItem")}
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setAddName("");
                setAddNote("");
                setShowAdd(false);
              }}
            >
              {t("common:cancel")}
            </Button>
          </div>
        </div>
      )}

      {/* #1009: 直前に追加したアイテムと一緒に買われることが多い商品のサジェスト */}
      <CooccurrenceSuggestion
        suggestions={cooccurrenceSuggestions}
        isAdding={upsert.isPending}
        onAdd={(name) => {
          void handleAddSuggested(name);
        }}
        onDismiss={() => setCooccurrenceFor(null)}
      />

      {shoppingMode ? (
        <>
          {/* #1021: 買い物中モードのオフラインキューに残っている未同期アクション
              （購入確定・買い物リストへの追加）の確認・個別破棄の導線。 */}
          <OfflineQueuePanel
            actions={offlineQueue.queuedActions}
            householdMismatch={offlineQueue.householdMismatch}
            onRetry={offlineQueue.retryQueuedActions}
            onRequestDiscard={(action) => setDiscardQueueAction(action)}
          />
          <ShoppingModeView
            plannedItems={shoppingModePlannedItems}
            onPurchase={(id) => {
              clearPendingPurchaseImage();
              setPendingPurchaseId(id);
            }}
            onDelete={(id) => setDeleteId(id)}
            lowStockItems={lowStockAlerts}
            expiringItems={expiringAlerts}
            addedItemIds={addedAlertItemIds}
            onAddAlert={(entry) => {
              void handleAddAlertToList(entry);
            }}
            addingItemId={addingAlertId}
            isLoading={shoppingModeLoading}
            isError={shoppingModeIsError}
            onRetry={retryShoppingMode}
            resolveCheapestStore={resolveCheapestStore}
            checkedCartItemIds={cartCheckOff.checkedIds}
            onToggleCartCheck={cartCheckOff.toggle}
          />
        </>
      ) : (
        <>
          {/* Tabs */}
          <div className="flex rounded-lg border p-2" role="tablist" {...shoppingTablistProps}>
            {SHOPPING_TABS.map((s) => (
              <button
                key={s}
                id={shoppingTabIds[s]}
                role="tab"
                aria-selected={tab === s}
                aria-controls={`${shoppingTabIds[s]}-panel`}
                {...getShoppingTabProps(s)}
                className={`flex-1 rounded py-2 text-sm font-medium transition-colors ${
                  tab === s
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
                onClick={() => {
                  setTab(s);
                  setShowAdd(false);
                  setEditId(null);
                }}
              >
                {t(tabLabelKey[s])}
              </button>
            ))}
          </div>

          <div
            id={`${activeShoppingTabId}-panel`}
            role="tabpanel"
            aria-labelledby={activeShoppingTabId}
            tabIndex={0}
            className="space-y-4"
          >
            {/* Sort / group control */}
            {items.length > 0 && (
              <div className="flex items-center justify-end gap-2">
                <label htmlFor="shopping-sort" className="text-xs text-muted-foreground">
                  {t("sortLabel")}
                </label>
                <Select
                  id="shopping-sort"
                  className="h-8 w-auto"
                  value={sort}
                  onChange={(e) => {
                    if (isShoppingSortKey(e.target.value)) handleSortChange(e.target.value);
                  }}
                >
                  {SHOPPING_SORT_KEYS.map((key) => (
                    <option key={key} value={key}>
                      {t(sortLabelKey[key])}
                    </option>
                  ))}
                </Select>
              </div>
            )}

            {/* Clear purchased button */}
            {tab === "purchased" && items.length > 0 && (
              <div className="flex justify-end">
                <Button
                  variant="outline"
                  size="sm"
                  className="text-destructive hover:text-destructive"
                  onClick={() => setShowClearPurchased(true)}
                >
                  {t("clearPurchased")}
                </Button>
              </div>
            )}

            {/* List */}
            {isLoading ? (
              <ShoppingListSkeleton />
            ) : shoppingTabIsError ? (
              <div className="flex flex-col items-center gap-4 rounded-lg border border-destructive p-6 text-center text-destructive">
                <p className="text-sm">{tc("unknownError")}</p>
                <Button variant="outline" size="sm" onClick={retryShoppingTab}>
                  {tc("retry")}
                </Button>
              </div>
            ) : items.length === 0 ? (
              <p className="py-8 text-center text-muted-foreground">
                {tab === "planned" ? t("noItems") : t("noPurchased")}
              </p>
            ) : groups ? (
              <div className="space-y-4">
                {groups.map((group) => (
                  <div key={group.categoryId ?? "__other__"} className="space-y-2">
                    <ShoppingGroupHeader
                      name={group.categoryName}
                      color={group.color}
                      count={group.items.length}
                      otherLabel={t("groupOther")}
                    />
                    {group.items.map(renderRow)}
                  </div>
                ))}
              </div>
            ) : (
              <div className="space-y-2">{sortedItems.map(renderRow)}</div>
            )}
          </div>
        </>
      )}
    </PullToRefresh>
  );
};

export const Route = createFileRoute("/_auth/shopping")({
  component: ShoppingPage,
});
