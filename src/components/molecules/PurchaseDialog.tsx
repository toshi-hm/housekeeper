import { X } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Spinner } from "@/components/atoms/Spinner";
import { MultiTagSelect } from "@/components/molecules/MultiTagSelect";
import { ItemForm } from "@/components/organisms/ItemForm";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useDialogA11y } from "@/hooks/useDialogA11y";
import { useItemLots } from "@/hooks/useItemLots";
import { useCreateTag, useItemTagIds, useTags } from "@/hooks/useTags";
import { useUserSettings } from "@/hooks/useUserSettings";
import { toLocalDateKey } from "@/lib/dateUtils";
import type { Item, ItemFormValues } from "@/types/item";

interface PurchaseDialogProps {
  open: boolean;
  itemName?: string;
  /**
   * #830: `linked_item_id` 一致で既存アイテムへ統合されることが事前に分かって
   * いる場合の、その既存アイテムの現在値。渡された場合、フォームの初期値を
   * この値で埋めて既存値を確認できるようにし、送信時の入力（カテゴリ/保管場所/
   * メモ等）が items 行へ反映されることをバナーで明示する。
   * バーコード一致による統合は購入完了時にしか判明しないため対象外。
   */
  existingItem?: Item | null;
  /**
   * 紐づくアイテムを取得中。フォームは開いた時点の初期値を使い続けるため、取得が終わるまで
   * 出さない。空の初期値のまま確定すると、既存アイテムの値を空で上書きしてしまう（#1472）。
   */
  isLoadingExistingItem?: boolean;
  /**
   * #1415: 買い物リストの行の希望数（`desired_units`）。数量欄の初期値にする。
   * 未指定や 1 未満・整数でない値のときは 1 にする。
   */
  defaultUnits?: number | null;
  /**
   * `tagIds` は `existingItem` 指定かつ既存タグの取得完了後のみ渡される
   * （統合先アイテムに設定するタグ一式。未取得のまま空配列で上書きして全タグが外れるのを防ぐ）。
   */
  onSubmit: (values: ItemFormValues, tagIds?: string[]) => void;
  onClose: () => void;
  isSubmitting?: boolean;
  onPendingFileChange?: (file: File | null) => void;
  onPendingImageUrlChange?: (url: string | null) => void;
}

/** #1415: 数量欄の初期値。希望数が正の整数ならそれを、そうでなければ 1 を使う。 */
const resolveInitialUnits = (defaultUnits: number | null | undefined): number =>
  typeof defaultUnits === "number" && Number.isInteger(defaultUnits) && defaultUnits >= 1
    ? defaultUnits
    : 1;

export const PurchaseDialog = (props: PurchaseDialogProps) =>
  props.open ? <PurchaseDialogContent {...props} /> : null;

const PurchaseDialogContent = ({
  itemName,
  existingItem,
  isLoadingExistingItem = false,
  defaultUnits,
  onSubmit,
  onClose,
  isSubmitting = false,
  onPendingFileChange,
  onPendingImageUrlChange,
}: PurchaseDialogProps) => {
  const { t } = useTranslation("shopping");
  const { t: tItems } = useTranslation("items");
  const { t: tCommon } = useTranslation("common");
  const titleId = useId();
  const containerRef = useDialogA11y<HTMLDivElement>({
    open: true,
    onClose,
    disableClose: isSubmitting,
  });
  const { data: tags = [] } = useTags();
  const createTag = useCreateTag();
  const { data: userSettings } = useUserSettings();
  const itemTagsQuery = useItemTagIds(existingItem?.id ?? "");
  // 購入店は items ではなくロット単位の値なので、直近の購入店を初期値にする。
  const lotsQuery = useItemLots(existingItem?.id ?? "");
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [tagsInitialized, setTagsInitialized] = useState(false);
  // 統合先アイテムの既存タグを一度だけ初期値として取り込む（EditItemPage と同じ方式）。
  if (existingItem && !tagsInitialized && itemTagsQuery.isSuccess) {
    setTagsInitialized(true);
    setSelectedTagIds(itemTagsQuery.data);
  }

  // #830: 既存アイテムへ統合される場合、フォームの初期値をそのアイテムの現在値で
  // 埋める。空欄のまま保存すると入力済みの値が消えたように見えるのを防ぐ。
  const initialUnits = resolveInitialUnits(defaultUnits);
  // 購入日が空だと支出の集計に入らないため、今日を初期値にする（#1562）。
  const today = toLocalDateKey(new Date());
  const lastStoreName =
    [...(lotsQuery.data ?? [])].reverse().find((lot) => lot.store_name)?.store_name ?? null;
  const defaultValues: Partial<ItemFormValues> = existingItem
    ? {
        name: itemName ?? existingItem.name,
        barcode: existingItem.barcode ?? "",
        category_id: existingItem.category_id ?? null,
        storage_location_id: existingItem.storage_location_id ?? null,
        pin_x: existingItem.pin_x ?? null,
        pin_y: existingItem.pin_y ?? null,
        notes: existingItem.notes ?? "",
        minimum_stock: existingItem.minimum_stock ?? null,
        auto_reorder: existingItem.auto_reorder ?? false,
        reorder_threshold: existingItem.reorder_threshold ?? null,
        reorder_lead_days: existingItem.reorder_lead_days ?? null,
        days_use_after_opening: existingItem.days_use_after_opening ?? null,
        warranty_until: existingItem.warranty_until ?? "",
        expiry_type: existingItem.expiry_type ?? null,
        // 統合先が日用品なら期限欄を出さない。渡し忘れると null 上書きで
        // 種別の個別指定が消える（#929 セルフレビュー）。
        item_type: existingItem.item_type ?? null,
        // 内包量・単位・購入店も既存値を初期表示する。内包量はロット残量の基準なので
        // 下の ItemForm 側で変更不可にする（NewItemPage の既存アイテム統合と同じ扱い）。
        content_amount: existingItem.content_amount,
        content_unit: existingItem.content_unit,
        image_path: existingItem.image_path ?? "",
        units: initialUnits,
        purchase_date: today,
      }
    : {
        name: itemName ?? "",
        units: initialUnits,
        purchase_date: today,
        // 新規登録画面と同じく、設定のデフォルト単位を使う。
        ...(userSettings?.default_unit ? { content_unit: userSettings.default_unit } : undefined),
      };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end bg-black/50 sm:items-center sm:justify-center"
      onClick={() => !isSubmitting && onClose()}
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="w-full max-h-[90vh] overflow-y-auto rounded-t-2xl bg-background p-4 shadow-xl sm:max-w-lg sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 id={titleId} className="text-lg font-bold">
            {t("purchaseDialog")}
          </h2>
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label={tCommon("close")}
          >
            <X className="h-5 w-5" />
          </Button>
        </div>
        {existingItem && (
          <p className="mb-4 rounded-md border border-blue-200 bg-blue-50 p-2 text-sm text-blue-800 dark:border-blue-800 dark:bg-blue-950/30 dark:text-blue-200">
            {t("mergeIntoExistingItem", { name: existingItem.name })}
          </p>
        )}
        {isLoadingExistingItem ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : (
          <ItemForm
            // 開いた後に既存アイテムが見つかったら、その値を初期値にして作り直す（#1472）
            key={existingItem?.id ?? "new"}
            defaultValues={defaultValues}
            // 直近の購入店はロット取得後にしか判明しない。フォームを作り直すと入力が消える (#1462)。
            lateStoreName={lastStoreName}
            onSubmit={(values) =>
              onSubmit(values, existingItem && tagsInitialized ? selectedTagIds : undefined)
            }
            disableContentAmount={!!existingItem}
            keepNameOnScan={!!existingItem}
            extraFields={
              existingItem ? (
                <div className="space-y-2">
                  <Label>{tItems("tags")}</Label>
                  <MultiTagSelect
                    tags={tags}
                    selectedIds={selectedTagIds}
                    onChange={setSelectedTagIds}
                    onCreate={(name) => createTag.mutateAsync({ name })}
                    labels={{
                      placeholder: tItems("tagPlaceholder"),
                      addLabel: tItems("addTag"),
                      removeLabel: tCommon("delete"),
                      empty: tItems("tagsEmpty"),
                    }}
                  />
                </div>
              ) : undefined
            }
            isSubmitting={isSubmitting}
            submitLabel={t("createItemFromPurchase")}
            onPendingFileChange={onPendingFileChange}
            onPendingImageUrlChange={onPendingImageUrlChange}
          />
        )}
      </div>
    </div>
  );
};
