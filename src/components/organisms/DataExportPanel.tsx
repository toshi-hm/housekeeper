import { Download } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { useAllConsumptionLogs } from "@/hooks/useConsumptionLogs";
import { useAllItemLots, useAllItemLotsFull } from "@/hooks/useItemLots";
import { useItems, useItemsForExport } from "@/hooks/useItems";
import { useCategories, useStorageLocations } from "@/hooks/useMasterData";
import { useUpdateUserSettings } from "@/hooks/useUserSettings";
import {
  buildConsumptionHistoryRows,
  buildExportFilename,
  buildPurchaseHistoryRows,
  downloadTextFile,
  type ExportPeriod,
  filterHistoryRowsByPeriod,
  historyRowsToCSV,
  type ItemLotExport,
  itemsToCSV,
  itemsToICS,
  itemsToJSON,
} from "@/lib/export";
import { useToast } from "@/lib/toast-context";

type HistoryTarget = "consumption" | "purchase" | "both";

/** 設定ページの「データのエクスポート」セクション（#66 / #358 / #381）。
 *  在庫データを CSV / JSON で、消費・購入履歴を CSV でクライアントサイドのみで書き出す。 */
export const DataExportPanel = () => {
  const { t } = useTranslation("settings");
  const { toast } = useToast();

  const itemsQuery = useItems({}, "created_at");
  const categoriesQuery = useCategories();
  const locationsQuery = useStorageLocations();
  const fullLotsQuery = useAllItemLotsFull();
  const { data: items = [] } = itemsQuery;
  const { data: categories = [] } = categoriesQuery;
  const { data: locations = [] } = locationsQuery;
  const { data: fullLots = [] } = fullLotsQuery;

  const itemLookupsQuery = useItemsForExport();
  const consumptionLogsQuery = useAllConsumptionLogs();
  const purchaseLotsQuery = useAllItemLots();
  const { data: itemLookups = [] } = itemLookupsQuery;
  const { data: consumptionLogs = [] } = consumptionLogsQuery;
  const { data: purchaseLots = [] } = purchaseLotsQuery;

  const [period, setPeriod] = useState<ExportPeriod>("30d");
  const [target, setTarget] = useState<HistoryTarget>("both");
  const updateUserSettings = useUpdateUserSettings();

  const itemLookupMap = useMemo(() => new Map(itemLookups.map((i) => [i.id, i])), [itemLookups]);
  const categoryNameMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories],
  );
  const lotsByItemId = useMemo(() => {
    const map = new Map<string, ItemLotExport[]>();
    for (const lot of fullLots) {
      const lots = map.get(lot.item_id) ?? [];
      lots.push({
        id: lot.id,
        origin_lot_id: lot.origin_lot_id,
        units: lot.units,
        purchased_units: lot.purchased_units,
        opened_remaining: lot.opened_remaining,
        unit_price: lot.unit_price,
        purchase_date: lot.purchase_date,
        expiry_date: lot.expiry_date,
        store_name: lot.store_name,
        opened_at: lot.opened_at,
        frozen_at: lot.frozen_at,
        thawed_at: lot.thawed_at,
        freeze_days: lot.freeze_days,
        thaw_days: lot.thaw_days,
      });
      map.set(lot.item_id, lots);
    }
    return map;
  }, [fullLots]);
  const itemsPending =
    itemsQuery.isPending ||
    categoriesQuery.isPending ||
    locationsQuery.isPending ||
    fullLotsQuery.isPending;
  const itemsFailed =
    itemsQuery.isError ||
    categoriesQuery.isError ||
    locationsQuery.isError ||
    fullLotsQuery.isError;
  const historyPending =
    itemLookupsQuery.isPending ||
    categoriesQuery.isPending ||
    consumptionLogsQuery.isPending ||
    purchaseLotsQuery.isPending;
  const historyFailed =
    itemLookupsQuery.isError ||
    categoriesQuery.isError ||
    consumptionLogsQuery.isError ||
    purchaseLotsQuery.isError;

  const showExportError = () => toast(t("common:unknownError"), "error");

  const handleExportItemsCsv = () => {
    if (itemsFailed) {
      showExportError();
      return;
    }
    const csv = itemsToCSV(items, categories, locations);
    downloadTextFile(csv, buildExportFilename("items", "csv"), "text/csv;charset=utf-8");
    toast(t("exportSuccess"), "success");
  };

  const handleExportItemsJson = () => {
    if (itemsFailed) {
      showExportError();
      return;
    }
    const json = itemsToJSON(items, lotsByItemId);
    downloadTextFile(json, buildExportFilename("items", "json"), "application/json");
    toast(t("exportSuccess"), "success");
    // #815: このJSONエクスポートが唯一のバックアップ/リカバリー導線（DataImportPanel が
    // 読み込めるのはJSONのみ、CSVエクスポートは対象外）。成功時刻を記録し、ダッシュボードの
    // 未実行リマインダーバナーが参照する。
    updateUserSettings.mutate({ last_backup_export_at: new Date().toISOString() });
  };

  const handleExportItemsIcs = () => {
    if (itemsFailed) {
      showExportError();
      return;
    }
    const ics = itemsToICS(items, categories);
    downloadTextFile(ics, buildExportFilename("expiry", "ics"), "text/calendar;charset=utf-8");
    toast(t("exportSuccess"), "success");
  };

  const handleExportHistoryCsv = () => {
    if (historyFailed) {
      showExportError();
      return;
    }
    const rows = [
      ...(target !== "purchase"
        ? buildConsumptionHistoryRows(consumptionLogs, itemLookupMap, categoryNameMap)
        : []),
      ...(target !== "consumption"
        ? buildPurchaseHistoryRows(purchaseLots, itemLookupMap, categoryNameMap)
        : []),
    ];
    const filtered = filterHistoryRowsByPeriod(rows, period);
    const csv = historyRowsToCSV(filtered);
    downloadTextFile(csv, buildExportFilename("history", "csv"), "text/csv;charset=utf-8");
    toast(t("exportSuccess"), "success");
  };

  return (
    <div className="space-y-4">
      {/* Items export */}
      <div className="space-y-4 rounded-lg border p-4">
        <div>
          <p className="font-medium">{t("exportItems")}</p>
          <p className="text-xs text-muted-foreground">{t("exportItemsDescription")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={itemsPending}
            onClick={handleExportItemsCsv}
          >
            <Download className="mr-2 h-4 w-4" />
            {t("exportDownloadCsv")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={itemsPending}
            onClick={handleExportItemsJson}
          >
            <Download className="mr-2 h-4 w-4" />
            {t("exportDownloadJson")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={itemsPending}
            onClick={handleExportItemsIcs}
          >
            <Download className="mr-2 h-4 w-4" />
            {t("exportDownloadIcs")}
          </Button>
        </div>
      </div>

      {/* Consumption / purchase history export */}
      <div className="space-y-4 rounded-lg border p-4">
        <div>
          <p className="font-medium">{t("exportHistory")}</p>
          <p className="text-xs text-muted-foreground">{t("exportHistoryDescription")}</p>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="export-history-period">{t("exportPeriod")}</Label>
            <Select
              id="export-history-period"
              value={period}
              onChange={(e) => setPeriod(e.target.value as ExportPeriod)}
            >
              <option value="30d">{t("exportPeriodLast30Days")}</option>
              <option value="90d">{t("exportPeriodLast3Months")}</option>
              <option value="all">{t("exportPeriodAllTime")}</option>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="export-history-target">{t("exportTarget")}</Label>
            <Select
              id="export-history-target"
              value={target}
              onChange={(e) => setTarget(e.target.value as HistoryTarget)}
            >
              <option value="both">{t("exportTargetBoth")}</option>
              <option value="consumption">{t("exportTargetConsumption")}</option>
              <option value="purchase">{t("exportTargetPurchase")}</option>
            </Select>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={historyPending}
          onClick={handleExportHistoryCsv}
        >
          <Download className="mr-2 h-4 w-4" />
          {t("exportDownloadCsv")}
        </Button>
      </div>
    </div>
  );
};
