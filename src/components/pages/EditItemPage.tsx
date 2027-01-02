import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Spinner } from "@/components/atoms/Spinner";
import { ItemLoadError } from "@/components/molecules/ItemLoadError";
import { MultiTagSelect } from "@/components/molecules/MultiTagSelect";
import { ItemForm } from "@/components/organisms/ItemForm";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import {
  downloadExternalImageAsFile,
  removeItemImageFile,
  uploadItemImage,
} from "@/hooks/useItemImage";
import { useCreateLot, useItemLots, useUpdateLot } from "@/hooks/useItemLots";
import { useItem, useUpdateItem } from "@/hooks/useItems";
import { ITEM_TAGS_KEY, setItemTags, useCreateTag, useItemTagIds, useTags } from "@/hooks/useTags";
import { OfflineError } from "@/lib/requireOnline";
import { useToast } from "@/lib/toast-context";
import { getLotRemainingAmount, type ItemFormValues, type ItemLot } from "@/types/item";

interface EditItemPageProps {
  itemId: string;
}

export const EditItemPage = ({ itemId }: EditItemPageProps) => {
  const { t } = useTranslation("items");
  const { t: tc } = useTranslation("common");
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data: item, isLoading, isError, refetch: refetchItem } = useItem(itemId);
  const {
    data: lots = [],
    isLoading: lotsLoading,
    // 取得済みなら、裏での再取得の失敗で入力中のフォームを消さない（#1558）。
    isLoadingError: lotsError,
    refetch: refetchLots,
  } = useItemLots(itemId);
  const updateItem = useUpdateItem(itemId);
  const updateLot = useUpdateLot();
  const createLot = useCreateLot();
  const { toast } = useToast();
  const pendingFileRef = useRef<File | null>(null);
  const pendingImageUrlRef = useRef<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [selectedLotId, setSelectedLotId] = useState<string | null>(null);
  // フォームに表示した時点のロット。ItemForm は初期値を最初の 1 回だけ読むため、編集中に
  // 再取得した新しいロットと比べると、ほかの端末の消費を見落として在庫を戻してしまう。
  const [shownLot, setShownLot] = useState<ItemLot | null>(null);

  const { data: tags = [] } = useTags();
  const createTag = useCreateTag();
  const itemTagsQuery = useItemTagIds(itemId);
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [tagsInitialized, setTagsInitialized] = useState(false);
  // 既存タグの初回ロード時に選択状態へ反映する（render 中の state 調整）
  if (!tagsInitialized && itemTagsQuery.isSuccess) {
    setTagsInitialized(true);
    setSelectedTagIds(itemTagsQuery.data);
  }

  // 使い切ったロットも購入履歴として残るため、在庫の残っている最初のロットを開く。
  // 初回に決めた ID を保持し、編集中の再取得で別のロットへ切り替わらない（入力が消えない）ようにする。
  const hasStock = (lot: ItemLot) =>
    getLotRemainingAmount(lot.units, item?.content_amount ?? 1, lot.opened_remaining ?? null) > 0;
  if (selectedLotId === null && item && lots[0]) {
    setSelectedLotId((lots.find(hasStock) ?? lots[0]).id);
  }
  const selectedLot = lots.find((lot) => lot.id === selectedLotId) ?? lots[0] ?? null;
  if (selectedLot && shownLot?.id !== selectedLot.id) setShownLot(selectedLot);

  const lotOptionLabel = (lot: ItemLot, index: number): string => {
    if (!hasStock(lot)) return t("lotOptionUsedUp", { index });
    return lot.expiry_date
      ? t("lotOptionWithExpiry", { index, units: lot.units, expiry: lot.expiry_date })
      : t("lotOption", { index, units: lot.units });
  };

  const handleSubmit = async (values: ItemFormValues) => {
    setIsSubmitting(true);
    try {
      const oldImagePath = item?.image_path ?? null;
      // units / opened_remaining / purchase_date / expiry_date reflect only the
      // *selected lot*, not the item-level aggregate. When a lot exists, those
      // fields must be written via updateLot → syncItemAggregate instead, or a
      // failed lot update would leave the items row polluted with partial,
      // lot-only values (#483). Only fall back to writing them directly on
      // items when the item has no lots at all.
      const lotOnlyKeys = [
        "units",
        "opened_remaining",
        "unit_price",
        "purchase_date",
        "expiry_date",
        "store_name",
      ] as const;
      // #824: an item with zero lots (e.g. fully consumed via
      // bulk_consume_items) has no lot to write units/etc. onto. Writing
      // them straight to `items` here would desync it from the lot-based
      // consumption flow — the consume page and syncItemAggregate only ever
      // look at item_lots, so that stock would show as "in stock" but be
      // unconsumable, and silently vanish the next time a lot is added. Only
      // fall back to writing them directly on items when the edit leaves the
      // item lot-less with zero units too (nothing to back with a lot).
      const needsNewLot = !selectedLot && values.units > 0;
      const itemLevelValues: Partial<ItemFormValues> = { ...values };
      if (selectedLot || needsNewLot) {
        for (const key of lotOnlyKeys) delete itemLevelValues[key];
      }
      const updatePayload: Partial<ItemFormValues> = itemLevelValues;
      await updateItem.mutateAsync(updatePayload);
      try {
        // #1201: 既存タグの取得が完了するまで selectedTagIds は空配列のため、
        // その状態で保存すると差分計算で既存タグが全て外れてしまう。
        if (tagsInitialized) await setItemTags(itemId, selectedTagIds);
      } catch {
        // タグ保存失敗は非致命
      }
      // #1250: タグのキャッシュキーは ["items"] の配下ではないため個別に無効化する
      await qc.invalidateQueries({ queryKey: ITEM_TAGS_KEY });
      if (selectedLot) {
        // #825: while this form was open the lot may have been consumed (dashboard
        // quick-consume, another device, ...). Compare against what the form showed, and leave
        // the stock alone unless the user changed it here.
        const shown = shownLot ?? selectedLot;
        const shownStock = {
          units: shown.units,
          opened_remaining: shown.opened_remaining ?? null,
        };
        const stock = {
          units: values.units,
          opened_remaining: values.opened_remaining ?? null,
        };
        const stockChanged =
          stock.units !== shownStock.units ||
          stock.opened_remaining !== shownStock.opened_remaining;
        try {
          await updateLot.mutateAsync({
            lotId: selectedLot.id,
            itemId,
            values: {
              ...(stockChanged ? stock : {}),
              unit_price: values.unit_price ?? null,
              purchase_date: values.purchase_date ?? null,
              expiry_date: values.expiry_date ?? null,
              store_name: values.store_name ?? null,
            },
            expected: stockChanged ? shownStock : undefined,
            clearPurchaseDate: !values.purchase_date && !!shown.purchase_date,
          });
        } catch {
          // Item was updated but lot update failed — show warning and navigate
          toast(t("lotUpdateFailed"), "warning");
          await qc.invalidateQueries({ queryKey: ["items"] });
          void navigate({
            to: "/items/$itemId",
            params: { itemId },
            search: (prev) => ({ dashboard: prev.dashboard }),
          });
          return;
        }
      } else if (needsNewLot) {
        try {
          await createLot.mutateAsync({
            itemId,
            values: {
              units: values.units,
              opened_remaining: values.opened_remaining ?? null,
              unit_price: values.unit_price ?? null,
              purchase_date: values.purchase_date ?? null,
              expiry_date: values.expiry_date ?? null,
              store_name: values.store_name ?? null,
            },
          });
        } catch {
          // Item was updated but lot creation failed — show warning and navigate
          toast(t("lotCreateFailed"), "warning");
          await qc.invalidateQueries({ queryKey: ["items"] });
          void navigate({
            to: "/items/$itemId",
            params: { itemId },
            search: (prev) => ({ dashboard: prev.dashboard }),
          });
          return;
        }
      }
      const pendingFile = pendingFileRef.current;
      const pendingImageUrl = pendingImageUrlRef.current;
      if (pendingFile || pendingImageUrl) {
        try {
          const file =
            pendingFile ??
            (pendingImageUrl ? await downloadExternalImageAsFile(pendingImageUrl) : null);
          if (file) await uploadItemImage({ itemId, file, oldImagePath, queryClient: qc });
        } catch (err) {
          toast(
            err instanceof OfflineError ? t("common:offlineError") : t("imageUploadFailed"),
            err instanceof OfflineError ? "error" : "warning",
          );
          await qc.invalidateQueries({ queryKey: ["items"] });
          void navigate({
            to: "/items/$itemId",
            params: { itemId },
            search: (prev) => ({ dashboard: prev.dashboard }),
          });
          return;
        }
      } else if (oldImagePath && !values.image_path) {
        // Image was deleted without a replacement — clean up the orphaned storage file.
        // Non-fatal: DB is already updated above, so we just swallow the error.
        try {
          await removeItemImageFile(oldImagePath);
        } catch {
          // storage cleanup failure is non-fatal
        }
      }
      toast(t("updateSuccess"), "success");
      await qc.invalidateQueries({ queryKey: ["items"] });
      void navigate({
        to: "/items/$itemId",
        params: { itemId },
        search: (prev) => ({ dashboard: prev.dashboard }),
      });
    } catch {
      // error is handled by the mutation's onError
    } finally {
      setIsSubmitting(false);
    }
  };

  if (isLoading || lotsLoading) {
    return (
      <div className="flex min-h-[200px] items-center justify-center">
        <Spinner />
      </div>
    );
  }

  if (isError && !item) {
    return (
      <ItemLoadError
        onRetry={() => void refetchItem()}
        onBack={() => void navigate({ to: "/", search: (prev) => prev.dashboard ?? {} })}
      />
    );
  }

  if (!item) {
    return (
      <div className="space-y-4">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => void navigate({ to: "/", search: (prev) => prev.dashboard ?? {} })}
          aria-label={t("back")}
        >
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <div className="space-y-4 rounded-lg border border-destructive p-4 text-destructive">
          <p className="font-medium">{t("itemNotFound")}</p>
          <p className="text-sm text-muted-foreground">{t("itemNotFoundDescription")}</p>
          <Button
            variant="outline"
            onClick={() => void navigate({ to: "/", search: (prev) => prev.dashboard ?? {} })}
          >
            {t("backToItems")}
          </Button>
        </div>
      </div>
    );
  }

  // #1229: ロット取得に失敗した状態を「ロットなし」とみなすと、保存時に既存ロットとは
  // 別のロットを新規作成して在庫が重複するため、フォームを出さずに再試行を促す。
  if (lotsError) {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <div role="alert" className="space-y-4 rounded-lg border border-destructive p-4">
          <p className="text-sm text-destructive">{t("loadError")}</p>
          <Button variant="outline" onClick={() => void refetchLots()}>
            {tc("retry")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex items-center gap-4">
        <Button
          variant="ghost"
          size="icon"
          onClick={() =>
            void navigate({
              to: "/items/$itemId",
              params: { itemId },
              search: (prev) => ({ dashboard: prev.dashboard }),
            })
          }
          aria-label={t("back")}
        >
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <h1 className="text-xl font-bold">{t("editItem")}</h1>
      </div>
      {lots.length > 1 && (
        <div className="space-y-2 rounded-lg border p-4">
          <Label htmlFor="lot-select">{t("editLot")}</Label>
          <Select
            id="lot-select"
            value={selectedLot?.id ?? ""}
            onChange={(e) => setSelectedLotId(e.target.value)}
          >
            {lots.map((lot, index) => (
              <option key={lot.id} value={lot.id}>
                {lotOptionLabel(lot, index + 1)}
              </option>
            ))}
          </Select>
        </div>
      )}
      <ItemForm
        keepNameOnScan
        key={item.id}
        lotKey={selectedLot?.id}
        defaultValues={{
          name: item.name,
          barcode: item.barcode ?? undefined,
          category_id: item.category_id,
          // #929 セルフレビュー: item_type / expiry_type を渡し忘れると、編集画面から
          // 保存しただけで種別の個別指定と賞味/消費期限の区別が NULL に消える。
          item_type: item.item_type ?? null,
          storage_location_id: item.storage_location_id,
          units: selectedLot?.units ?? item.units,
          content_amount: item.content_amount,
          content_unit: item.content_unit,
          // #1299: ロット選択中は null も含めてそのロットの値を使う（集計値へ落とさない）
          opened_remaining: selectedLot ? selectedLot.opened_remaining : item.opened_remaining,
          unit_price: selectedLot?.unit_price ?? null,
          store_name: selectedLot?.store_name ?? null,
          purchase_date: selectedLot
            ? (selectedLot.purchase_date ?? undefined)
            : (item.purchase_date ?? undefined),
          expiry_date: selectedLot
            ? (selectedLot.expiry_date ?? undefined)
            : (item.expiry_date ?? undefined),
          expiry_type: item.expiry_type ?? null,
          warranty_until: item.warranty_until ?? undefined,
          notes: item.notes ?? undefined,
          image_path: item.image_path ?? undefined,
          minimum_stock: item.minimum_stock ?? null,
          days_use_after_opening: item.days_use_after_opening ?? null,
          pin_x: item.pin_x ?? null,
          pin_y: item.pin_y ?? null,
          auto_reorder: item.auto_reorder ?? false,
          reorder_threshold: item.reorder_threshold ?? null,
          reorder_lead_days: item.reorder_lead_days ?? null,
        }}
        onSubmit={(values) => {
          void handleSubmit(values);
        }}
        isSubmitting={isSubmitting}
        onPendingFileChange={(file) => {
          pendingFileRef.current = file;
        }}
        onPendingImageUrlChange={(url) => {
          pendingImageUrlRef.current = url;
        }}
        disableContentAmount={lots.length > 0}
        extraFields={
          <div className="space-y-2">
            <Label>{t("tags")}</Label>
            <MultiTagSelect
              tags={tags}
              selectedIds={selectedTagIds}
              onChange={setSelectedTagIds}
              onCreate={(name) => createTag.mutateAsync({ name })}
              labels={{
                placeholder: t("tagPlaceholder"),
                addLabel: t("addTag"),
                removeLabel: t("common:delete"),
                empty: t("tagsEmpty"),
              }}
            />
          </div>
        }
      />
    </div>
  );
};
