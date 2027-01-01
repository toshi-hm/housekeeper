import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  ArrowLeft,
  Calendar,
  ClipboardCheck,
  Copy,
  Edit,
  Hash,
  History,
  JapaneseYen,
  Layers,
  Map,
  MapPin,
  Package,
  QrCode,
  RefreshCw,
  StickyNote,
  Trash2,
  TrendingDown,
  Zap,
} from "lucide-react";
import { type ReactNode, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { z } from "zod";

import { ExpiryBadge } from "@/components/atoms/ExpiryBadge";
import { FrozenBadge } from "@/components/atoms/FrozenBadge";
import { ItemImage } from "@/components/atoms/ItemImage";
import { OpenedAlertBadge } from "@/components/atoms/OpenedAlertBadge";
import { Skeleton } from "@/components/atoms/Skeleton";
import { TagBadge } from "@/components/atoms/TagBadge";
import { DeletionReasonDialog } from "@/components/molecules/DeletionReasonDialog";
import { ImageLightbox } from "@/components/molecules/ImageLightbox";
import { ItemConsumptionMiniChart } from "@/components/molecules/ItemConsumptionMiniChart";
import { ItemLoadError } from "@/components/molecules/ItemLoadError";
import { QRCodeDialog } from "@/components/molecules/QRCodeDialog";
import { ItemWarranty } from "@/components/organisms/ItemWarranty";
import { LotFreezingControls } from "@/components/organisms/LotFreezingControls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useConsumptionLogs } from "@/hooks/useConsumptionLogs";
import { useSignedItemImage } from "@/hooks/useItemImage";
import { useItemLots } from "@/hooks/useItemLots";
import { restoreItem, useItem, useSoftDeleteItem, useVerifyItem } from "@/hooks/useItems";
import { useCategories, useStorageLocations } from "@/hooks/useMasterData";
import { useRovingTabs } from "@/hooks/useRovingTabs";
import { useUpsertShoppingItem } from "@/hooks/useShoppingList";
import { useItemTagIds, useTags } from "@/hooks/useTags";
import { useUndoableAction } from "@/hooks/useUndoableAction";
import { useUserSettings } from "@/hooks/useUserSettings";
import { dashboardSearchSchema } from "@/lib/dashboardSearch";
import { parseLocalDate } from "@/lib/dateUtils";
import { computeInventoryValue } from "@/lib/inventoryValue";
import { OfflineError } from "@/lib/requireOnline";
import { useToast } from "@/lib/toast-context";
import {
  getExpiryStatus,
  getLotEffectiveExpiry,
  getLotRemainingAmount,
  type ItemDeletionReason,
  type ItemLot,
  resolveItemType,
  resolveOpenedAlertThresholdDays,
} from "@/types/item";
import { computeConsumptionPaceForecast, computeItemConsumptionPace } from "@/types/stats";

const DetailRow = ({ icon, label, value }: { icon: ReactNode; label: string; value: string }) => (
  <div className="flex items-start gap-4">
    <span className="mt-0.5 text-muted-foreground">{icon}</span>
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm font-medium whitespace-pre-line">{value}</p>
    </div>
  </div>
);

const tabSchema = z.object({
  dashboard: dashboardSearchSchema.optional().catch(undefined),
  tab: z.enum(["info", "lots", "history"]).optional().default("info"),
});

export const ItemDetailPage = () => {
  const { t, i18n } = useTranslation("items");
  const { t: tc } = useTranslation("common");
  const { itemId } = Route.useParams();
  const { tab: detailTab, dashboard } = Route.useSearch();
  const navigate = useNavigate();
  const backToDashboard = () => void navigate({ to: "/", search: dashboard });
  const matches = useRouterState({ select: (s) => s.matches });
  const isChildActive = matches.some(
    (m) =>
      m.routeId === "/_auth/items/$itemId/consume" || m.routeId === "/_auth/items/$itemId/edit",
  );
  const { data: item, isLoading, isError, refetch: refetchItem } = useItem(itemId);
  const { data: lots = [], isError: lotsError, refetch: refetchLots } = useItemLots(itemId);
  const { data: categories = [] } = useCategories();
  const { data: locations = [] } = useStorageLocations();
  const { data: userSettings } = useUserSettings();
  const deleteItem = useSoftDeleteItem();
  const verifyItem = useVerifyItem();
  const upsertShopping = useUpsertShoppingItem();
  const { data: logs = [], isError: logsError, refetch: refetchLogs } = useConsumptionLogs(itemId);
  const { data: signedImageUrl } = useSignedItemImage(item?.image_path);
  const { toast } = useToast();
  const consumptionPace = useMemo(() => {
    const currentStock = item
      ? getLotRemainingAmount(item.units, item.content_amount, item.opened_remaining ?? null)
      : 0;
    return computeItemConsumptionPace(logs, currentStock, item?.content_unit ?? "");
  }, [logs, item]);
  const qc = useQueryClient();
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showQRCode, setShowQRCode] = useState(false);
  const [showLightbox, setShowLightbox] = useState(false);

  // アイテム削除の取り消し（#478）: ソフトデリートなので deleted_at を戻すだけで
  // 復元できる。確認ダイアログ自体は維持しつつ、削除後数秒はUndoできる安全網を追加する。
  const deleteUndo = useUndoableAction<{ itemId: string }>({
    durationMs: 8000,
    message: () => tc("deleteSuccess"),
    undoLabel: tc("undo"),
    onUndo: async (_id, payload) => {
      try {
        await restoreItem(payload.itemId);
        await qc.invalidateQueries({ queryKey: ["items"], refetchType: "all" });
        toast(tc("undoSuccess"), "success");
      } catch (err) {
        toast(err instanceof OfflineError ? tc("offlineError") : tc("unknownError"), "error");
        throw err;
      }
    },
  });

  const setDetailTab = (tab: "info" | "lots" | "history") => {
    void navigate({ to: "/items/$itemId", params: { itemId }, search: { tab, dashboard } });
  };

  // #632: 実際に表示されているタブのみを対象に矢印キー/Home/Endでのroving tabindex
  // ナビゲーションを行う（lotsタブはlots.length > 0のときだけ表示される）。
  const visibleDetailTabs = (
    lots.length > 0 ? (["info", "lots", "history"] as const) : (["info", "history"] as const)
  ) satisfies readonly ("info" | "lots" | "history")[];
  const { tablistProps: detailTablistProps, getTabProps: getDetailTabProps } = useRovingTabs(
    visibleDetailTabs,
    detailTab,
    setDetailTab,
  );
  const infoTabId = useId();
  const lotsTabId = useId();
  const historyTabId = useId();

  const handleRestock = async () => {
    if (!item) return;
    try {
      await upsertShopping.mutateAsync({ name: item.name, linked_item_id: item.id });
      toast(t("restockSuccess"), "success");
    } catch {
      // error is handled by useUpsertShoppingItem.onError
    }
  };

  const handleVerify = async () => {
    if (!item) return;
    try {
      await verifyItem.mutateAsync(item.id);
    } catch {
      // error is handled by useVerifyItem.onError
    }
  };

  const category = categories.find((c) => c.id === item?.category_id);
  const location = locations.find((l) => l.id === item?.storage_location_id);

  const { data: allTags = [] } = useTags();
  const { data: itemTagIds = [] } = useItemTagIds(itemId);
  const itemTags = allTags.filter((tag) => itemTagIds.includes(tag.id));

  const handleDelete = async (reason: ItemDeletionReason) => {
    try {
      await deleteItem.mutateAsync({ id: itemId, reason });
      setShowDeleteConfirm(false);
      // Success toast (with an Undo action) is shown by deleteUndo.start —
      // the toast survives the navigation below since ToastProvider is
      // mounted above the router (#478).
      deleteUndo.start(itemId, { itemId });
      backToDashboard();
    } catch {
      setShowDeleteConfirm(false);
    }
  };

  if (isChildActive) {
    return <Outlet />;
  }

  if (isLoading) {
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-4">
          <Skeleton className="h-9 w-9 rounded-md" />
          <Skeleton className="h-6 w-48" />
        </div>
        <Skeleton className="aspect-video w-full rounded-lg" />
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="flex justify-between py-2">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-4 w-32" />
            </div>
          ))}
        </div>
        <div className="flex gap-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-9 w-20 rounded-md" />
          ))}
        </div>
      </div>
    );
  }

  if (isError && !item) {
    return <ItemLoadError onRetry={() => void refetchItem()} onBack={() => backToDashboard()} />;
  }

  if (!item) {
    return (
      <div className="space-y-4">
        <Button
          variant="ghost"
          size="icon"
          aria-label={tc("back")}
          onClick={() => backToDashboard()}
        >
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <div className="space-y-4 rounded-lg border border-destructive p-4 text-destructive">
          <p className="font-medium">{t("itemNotFound")}</p>
          <p className="text-sm text-muted-foreground">{t("itemNotFoundDescription")}</p>
          <Button variant="outline" onClick={() => backToDashboard()}>
            {t("backToItems")}
          </Button>
        </div>
      </div>
    );
  }

  const isEmpty = item.units === 0;
  // カテゴリを日用品へ切り替えると以前の期限が DB に残るが、日用品は期限なしとして扱う（#1505）
  const isDailyGoods = resolveItemType(item, category) === "daily_goods";
  const expiryDate = isDailyGoods ? null : item.expiry_date;
  const hasStock = (lot: ItemLot): boolean =>
    getLotRemainingAmount(lot.units, item.content_amount, lot.opened_remaining ?? null) > 0;
  const stockedLots = lots.filter(hasStock);
  const hasMultipleLots = stockedLots.length > 1;
  // 使い切ったロットは購入履歴として残るだけなので、在庫のあるロットの後に並べる (#1469)
  const orderedLots = [...stockedLots, ...lots.filter((lot) => !hasStock(lot))];
  const currentStock = getLotRemainingAmount(
    item.units,
    item.content_amount,
    item.opened_remaining ?? null,
  );
  const consumptionForecast = computeConsumptionPaceForecast(logs, currentStock, item.content_unit);
  const totalDisplay =
    item.opened_remaining !== null && item.opened_remaining !== undefined
      ? t("totalDisplayOpened", {
          units: item.units,
          remaining: item.opened_remaining,
          unit: item.content_unit,
        })
      : t("totalDisplaySealed", {
          units: item.units,
          amount: item.content_amount,
          unit: item.content_unit,
        });
  const inventoryValue = computeInventoryValue(lots, item.content_amount);

  return (
    <div className="space-y-4">
      <DeletionReasonDialog
        open={showDeleteConfirm}
        title={t("deleteItemTitle")}
        message={t("deleteConfirm")}
        confirmLabel={tc("delete")}
        isConfirming={deleteItem.isPending}
        onConfirm={(reason) => {
          void handleDelete(reason);
        }}
        onCancel={() => setShowDeleteConfirm(false)}
      />

      {showQRCode && (
        <QRCodeDialog
          value={`${window.location.origin}/items/${itemId}`}
          title={item.name}
          onClose={() => setShowQRCode(false)}
        />
      )}

      <ImageLightbox
        open={showLightbox}
        imageUrl={signedImageUrl}
        alt={item.name}
        onClose={() => setShowLightbox(false)}
      />

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          variant="ghost"
          size="icon"
          aria-label={tc("back")}
          onClick={() => backToDashboard()}
        >
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={isEmpty}
            onClick={() =>
              void navigate({
                to: "/items/$itemId/consume",
                params: { itemId },
                search: { lotId: undefined, dashboard },
              })
            }
          >
            <Zap className="h-4 w-4" />
            {t("consume")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void handleRestock()}
            disabled={upsertShopping.isPending}
          >
            <RefreshCw className="h-4 w-4" />
            {t("shopping:restock")}
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label={tc("edit")}
            onClick={() =>
              void navigate({
                to: "/items/$itemId/edit",
                params: { itemId },
                search: { dashboard },
              })
            }
          >
            <Edit className="h-4 w-4" />
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label={t("cloneItem")}
            onClick={() => void navigate({ to: "/items/new", search: { cloneFrom: itemId } })}
          >
            <Copy className="h-4 w-4" />
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label={t("qrCode")}
            onClick={() => setShowQRCode(true)}
          >
            <QrCode className="h-4 w-4" />
          </Button>
          <Button
            variant="destructive"
            size="icon"
            aria-label={tc("delete")}
            onClick={() => setShowDeleteConfirm(true)}
            disabled={deleteItem.isPending}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* 棚卸し（在庫確認） (#375) */}
      <Card>
        <CardContent className="flex items-center justify-between gap-4 p-4">
          <div>
            <p className="text-xs text-muted-foreground">{t("lastVerifiedAt")}</p>
            <p className="text-sm font-medium">
              {item.last_verified_at
                ? t("lastVerifiedAtValue", {
                    date: new Date(item.last_verified_at).toLocaleDateString(i18n.language),
                  })
                : t("neverVerified")}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void handleVerify()}
            disabled={verifyItem.isPending}
          >
            <ClipboardCheck className="h-4 w-4" />
            {t("verifyStock")}
          </Button>
        </CardContent>
      </Card>

      {/* Desktop: image + details side-by-side */}
      <div className="lg:flex lg:gap-6">
        {/* Item image */}
        <button
          type="button"
          className="block h-40 w-full overflow-hidden rounded-lg text-left disabled:cursor-default lg:h-64 lg:w-64 lg:shrink-0"
          aria-label={t("imageZoom")}
          disabled={!item.image_path}
          onClick={() => setShowLightbox(true)}
        >
          <ItemImage imagePath={item.image_path} alt={item.name} className="h-full w-full" />
        </button>

        <div className="mt-4 flex flex-1 flex-col space-y-4 lg:mt-0">
          {/* Name + badges */}
          <div>
            <h1 className="text-2xl font-bold">{item.name}</h1>
            <div className="mt-2 flex flex-wrap gap-2">
              {category && <Badge variant="secondary">{category.name}</Badge>}
              {isEmpty && (
                <Badge variant="outline" className="text-muted-foreground">
                  {t("emptyStock")}
                </Badge>
              )}
              {hasMultipleLots && (
                <Badge variant="outline" className="gap-2">
                  <Layers className="h-3 w-3" />
                  {t("lotCount", { count: stockedLots.length })}
                </Badge>
              )}
              <FrozenBadge count={item.frozen_lot_count} />
              <ExpiryBadge
                expiryDate={expiryDate}
                warningDays={userSettings?.expiry_warning_days}
                expiryType={item.expiry_type}
              />
              <OpenedAlertBadge
                openedAt={item.opened_at}
                thresholdDays={resolveOpenedAlertThresholdDays(item, category)}
              />
            </div>
            {itemTags.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {itemTags.map((tag) => (
                  <TagBadge key={tag.id} name={tag.name} color={tag.color} />
                ))}
              </div>
            )}
          </div>

          {/* #1231: ロット取得失敗を「ロットなし」と誤認させないよう明示する */}
          {lotsError && (
            <div
              role="alert"
              className="flex items-center justify-between gap-2 rounded-lg border border-destructive p-4 text-sm text-destructive"
            >
              <span>{t("lotsLoadError")}</span>
              <Button type="button" size="sm" variant="outline" onClick={() => void refetchLots()}>
                {tc("retry")}
              </Button>
            </div>
          )}

          {/* Tab navigation */}
          <div className="flex rounded-lg border p-2" role="tablist" {...detailTablistProps}>
            <button
              id={infoTabId}
              role="tab"
              aria-selected={detailTab === "info"}
              aria-controls={`${infoTabId}-panel`}
              {...getDetailTabProps("info")}
              className={`flex flex-1 items-center justify-center gap-2 rounded py-2 text-sm font-medium transition-colors ${detailTab === "info" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
              onClick={() => setDetailTab("info")}
            >
              <Package className="h-4 w-4" />
              {t("itemDetail")}
            </button>
            {lots.length > 0 && (
              <button
                id={lotsTabId}
                role="tab"
                aria-selected={detailTab === "lots"}
                aria-controls={`${lotsTabId}-panel`}
                {...getDetailTabProps("lots")}
                className={`flex flex-1 items-center justify-center gap-2 rounded py-2 text-sm font-medium transition-colors ${detailTab === "lots" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
                onClick={() => setDetailTab("lots")}
              >
                <Layers className="h-4 w-4" />
                {t("lots")}
                {hasMultipleLots && (
                  <span className="ml-2 rounded-full bg-primary/20 px-2 text-xs">
                    {stockedLots.length}
                  </span>
                )}
              </button>
            )}
            <button
              id={historyTabId}
              role="tab"
              aria-selected={detailTab === "history"}
              aria-controls={`${historyTabId}-panel`}
              {...getDetailTabProps("history")}
              className={`flex flex-1 items-center justify-center gap-2 rounded py-2 text-sm font-medium transition-colors ${detailTab === "history" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
              onClick={() => setDetailTab("history")}
            >
              <History className="h-4 w-4" />
              {t("consumeHistory")}
              {logs.length > 0 && (
                <span className="ml-2 rounded-full bg-primary/20 px-2 text-xs">{logs.length}</span>
              )}
            </button>
          </div>

          {detailTab === "info" && (
            <Card
              id={`${infoTabId}-panel`}
              role="tabpanel"
              aria-labelledby={infoTabId}
              tabIndex={0}
            >
              <CardContent className="space-y-4 p-4">
                {isDailyGoods && <ItemWarranty item={item} />}
                <DetailRow
                  icon={<Package className="h-4 w-4" />}
                  label={t("units")}
                  value={totalDisplay}
                />
                {inventoryValue && (
                  <DetailRow
                    icon={<JapaneseYen className="h-4 w-4" />}
                    label={t("inventoryValueLabel")}
                    value={t("inventoryValue", {
                      total: inventoryValue.totalValue.toLocaleString(),
                    })}
                  />
                )}
                {!isEmpty && (
                  <DetailRow
                    icon={<TrendingDown className="h-4 w-4" />}
                    label={t("remainingDaysForecast")}
                    value={
                      consumptionForecast.predictedRemainingDays !== null
                        ? t("remainingDaysForecastValue", {
                            days: consumptionForecast.predictedRemainingDays,
                          })
                        : t("remainingDaysForecastInsufficientData", {
                            count: consumptionForecast.logCount,
                          })
                    }
                  />
                )}
                {item.barcode && (
                  <DetailRow
                    icon={<Hash className="h-4 w-4" />}
                    label={t("barcode")}
                    value={item.barcode}
                  />
                )}
                {location && (
                  <div className="flex items-start justify-between gap-4">
                    <DetailRow
                      icon={<MapPin className="h-4 w-4" />}
                      label={t("storageLocation")}
                      value={location.name}
                    />
                    {location.photo_path && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          void navigate({
                            to: "/locations/$locationId",
                            params: { locationId: location.id },
                          })
                        }
                      >
                        <Map className="mr-2 h-4 w-4" />
                        {t("settings:viewMap")}
                      </Button>
                    )}
                  </div>
                )}
                {item.purchase_date && (
                  <DetailRow
                    icon={<Calendar className="h-4 w-4" />}
                    label={t("purchaseDate")}
                    value={parseLocalDate(item.purchase_date).toLocaleDateString(i18n.language)}
                  />
                )}
                {expiryDate && (
                  <DetailRow
                    icon={<Calendar className="h-4 w-4" />}
                    label={t("expiryDate")}
                    value={parseLocalDate(expiryDate).toLocaleDateString(i18n.language)}
                  />
                )}
                {item.notes && (
                  <DetailRow
                    icon={<StickyNote className="h-4 w-4" />}
                    label={t("notes")}
                    value={item.notes}
                  />
                )}
              </CardContent>
            </Card>
          )}

          {detailTab === "lots" && (
            <div
              id={`${lotsTabId}-panel`}
              role="tabpanel"
              aria-labelledby={lotsTabId}
              tabIndex={0}
              className="space-y-2"
            >
              {lots.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">{t("noLots")}</p>
              ) : (
                orderedLots.map((lot) => {
                  const depleted = !hasStock(lot);
                  const lotDisplay =
                    lot.opened_remaining !== null && lot.opened_remaining !== undefined
                      ? t("totalDisplayOpened", {
                          units: lot.units,
                          remaining: lot.opened_remaining,
                          unit: item.content_unit,
                        })
                      : t("totalDisplaySealed", {
                          units: lot.units,
                          amount: item.content_amount,
                          unit: item.content_unit,
                        });
                  const expiryStatus = getExpiryStatus(
                    isDailyGoods ? null : getLotEffectiveExpiry(lot),
                    userSettings?.expiry_warning_days,
                  );

                  return (
                    <Card key={lot.id}>
                      <CardContent className="p-4">
                        <div className="flex items-start justify-between gap-2">
                          <div className="space-y-0">
                            <p className="text-sm font-medium">
                              {t("lotLabel", { index: lots.indexOf(lot) + 1 })} — {lotDisplay}
                            </p>
                            {depleted && (
                              <Badge variant="outline" className="text-muted-foreground">
                                {t("emptyStock")}
                              </Badge>
                            )}
                            {!isDailyGoods && lot.expiry_date && (
                              <p
                                className={`text-xs ${depleted || lot.frozen_at ? "text-muted-foreground" : expiryStatus === "expired" ? "text-destructive" : expiryStatus === "expiring-soon" ? "text-warning" : "text-muted-foreground"}`}
                              >
                                {t("expiryDate")}:{" "}
                                {parseLocalDate(lot.expiry_date).toLocaleDateString(i18n.language)}
                              </p>
                            )}
                            {lot.purchase_date && (
                              <p className="text-xs text-muted-foreground">
                                {t("purchaseDate")}:{" "}
                                {parseLocalDate(lot.purchase_date).toLocaleDateString(
                                  i18n.language,
                                )}
                              </p>
                            )}
                          </div>
                          {(lot.units > 0 || lot.opened_remaining !== null) && (
                            <Button
                              variant="outline"
                              size="sm"
                              className="shrink-0"
                              onClick={() =>
                                void navigate({
                                  to: "/items/$itemId/consume",
                                  params: { itemId },
                                  search: { lotId: lot.id, dashboard },
                                })
                              }
                            >
                              <Zap className="h-3 w-3" />
                              {t("consume")}
                            </Button>
                          )}
                        </div>
                        <LotFreezingControls
                          key={`${lot.id}-${lot.updated_at}`}
                          lot={lot}
                          item={item}
                          category={category}
                          expiryStatus={expiryStatus}
                        />
                      </CardContent>
                    </Card>
                  );
                })
              )}
            </div>
          )}

          {detailTab === "history" && (
            <div
              id={`${historyTabId}-panel`}
              role="tabpanel"
              aria-labelledby={historyTabId}
              tabIndex={0}
              className="space-y-2"
            >
              {logsError ? (
                <div role="alert" className="space-y-4 py-6 text-center">
                  <p className="text-sm text-destructive">{t("historyLoadError")}</p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void refetchLogs()}
                  >
                    {tc("retry")}
                  </Button>
                </div>
              ) : logs.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">{t("noHistory")}</p>
              ) : (
                <>
                  <Card>
                    <CardContent className="p-4">
                      <ItemConsumptionMiniChart pace={consumptionPace} />
                    </CardContent>
                  </Card>
                  {logs.map((log) => (
                    <Card key={log.id}>
                      <CardContent className="p-4">
                        <div className="flex items-center justify-between">
                          <div>
                            <p className="flex items-center gap-2 text-sm font-medium">
                              −{log.delta_amount}
                              {log.delta_unit}
                              {log.note && (
                                <StickyNote
                                  className="h-3.5 w-3.5 text-muted-foreground"
                                  aria-label={t("historyNoteIndicator")}
                                />
                              )}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {log.units_before} → {log.units_after} {t("units")}
                            </p>
                            {log.note && (
                              <p className="mt-2 text-xs whitespace-pre-line text-muted-foreground">
                                {log.note}
                              </p>
                            )}
                          </div>
                          <p className="text-xs whitespace-nowrap text-muted-foreground">
                            {new Date(log.occurred_at).toLocaleDateString(i18n.language)}
                          </p>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export const Route = createFileRoute("/_auth/items/$itemId")({
  validateSearch: tabSchema,
  component: ItemDetailPage,
});
