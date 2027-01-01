import { AlertTriangle, Check, Loader2, Trash2, X } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { PriceIncreaseBadge } from "@/components/atoms/PriceIncreaseBadge";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import type { ReceiptPriceIncreaseAlert } from "@/lib/receiptPriceAlert";
import type { Category, StorageLocation } from "@/types/item";
import type { ReceiptDraftItem } from "@/types/receipt";

export type ReceiptRowStatus = "pending" | "registering" | "success" | "failed";

interface ReceiptLineItemRowProps {
  draft: ReceiptDraftItem;
  categories: Pick<Category, "id" | "name">[];
  locations: Pick<StorageLocation, "id" | "name">[];
  status?: ReceiptRowStatus;
  /** 一括登録中。順番待ちの行を変えても登録内容に反映されないため、操作させない（#1473） */
  disabled?: boolean;
  /** 商品名の入力エラー。無ければ表示しない（#1597） */
  nameError?: string;
  /** 商品名（完全一致）×店舗名での値上がり判定結果。無し/未判定ならnull/undefined
   *  で、その場合バッジは何も表示しない（#941）。 */
  priceAlert?: ReceiptPriceIncreaseAlert | null;
  onChange: (patch: Partial<ReceiptDraftItem>) => void;
  onRemove: () => void;
}

/** 抽出1行の編集UI（名前・数量・単価・カテゴリ・保管場所・期限日・除外チェック）。
 *  Supabase呼び出しは行わない（receipt-scan.md「フロントエンド」節）。 */
export const ReceiptLineItemRow = ({
  draft,
  categories,
  locations,
  status = "pending",
  disabled = false,
  nameError,
  priceAlert,
  onChange,
  onRemove,
}: ReceiptLineItemRowProps) => {
  const { t } = useTranslation("receiptScan");
  const { t: ti } = useTranslation("items");
  const isBusy = disabled || status === "registering" || status === "success";
  const idPrefix = useId();
  // #1222: 入力中は文字列で保持し、空欄や途中の値を許容する。確定は blur 時に行う。
  const [quantityText, setQuantityText] = useState<string | null>(null);
  const nameErrorId = `${idPrefix}-name-error`;
  const quantityFieldId = `${idPrefix}-quantity`;
  const unitPriceFieldId = `${idPrefix}-unit-price`;
  const categoryFieldId = `${idPrefix}-category`;
  const storageLocationFieldId = `${idPrefix}-storage-location`;
  const expiryDateFieldId = `${idPrefix}-expiry-date`;

  return (
    <div
      className={`space-y-2 rounded-lg border p-4 ${draft.included ? "" : "border-dashed text-muted-foreground"} ${
        draft.confidence === "low" ? "border-orange-300 bg-orange-50/50 dark:bg-orange-950/10" : ""
      }`}
    >
      {/* #823 a11y: dim the excluded state via a muted text color + dashed
       *  border rather than `opacity-50` on the whole row — opacity halves
       *  contrast for every descendant (inputs, selects, labels) and fails
       *  WCAG AA (axe `color-contrast`), whereas `text-muted-foreground` is
       *  already contrast-checked and used elsewhere in this same form. */}
      <div className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={draft.included}
          onChange={(e) => onChange({ included: e.target.checked })}
          disabled={isBusy}
          aria-label={t("includeRow")}
          className="h-4 w-4 shrink-0 rounded"
        />
        <Input
          value={draft.name}
          onChange={(e) => onChange({ name: e.target.value })}
          placeholder={t("itemNamePlaceholder")}
          disabled={isBusy}
          className="flex-1"
          aria-label={ti("name")}
          aria-invalid={!!nameError}
          aria-describedby={nameError ? nameErrorId : undefined}
        />
        {status === "registering" && (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" />
        )}
        {status === "success" && <Check className="h-4 w-4 shrink-0 text-emerald-600" />}
        {status === "failed" && <X className="h-4 w-4 shrink-0 text-destructive" />}
        {/* #923: failed行は一括登録で一度も成功していない（DB未反映）ため、
         *  pendingと同じくレビュー一覧から削除できる（DB呼び出し不要）。 */}
        {(status === "pending" || status === "failed") && (
          <button
            type="button"
            onClick={onRemove}
            disabled={disabled}
            aria-label={t("removeRow")}
            className="shrink-0 text-muted-foreground hover:text-destructive disabled:pointer-events-none disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </div>

      {nameError && (
        <p id={nameErrorId} role="alert" className="text-sm text-destructive">
          {nameError}
        </p>
      )}

      {draft.confidence === "low" && (
        <p className="flex items-center gap-2 text-xs text-orange-700 dark:text-orange-400">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          {t("lowConfidenceHint")}
        </p>
      )}

      {priceAlert && (
        <div>
          <PriceIncreaseBadge alert={priceAlert} />
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-2">
          <label htmlFor={quantityFieldId} className="text-xs text-muted-foreground">
            {t("quantity")}
          </label>
          <Input
            id={quantityFieldId}
            type="number"
            min={1}
            step={1}
            value={quantityText ?? draft.quantity}
            onChange={(e) => {
              setQuantityText(e.target.value);
              const n = Math.round(Number(e.target.value));
              if (e.target.value !== "" && n >= 1) onChange({ quantity: n });
            }}
            onBlur={() => {
              if (quantityText === null) return;
              onChange({ quantity: Math.max(1, Math.round(Number(quantityText)) || 1) });
              setQuantityText(null);
            }}
            disabled={isBusy}
          />
        </div>
        <div className="space-y-2">
          <label htmlFor={unitPriceFieldId} className="text-xs text-muted-foreground">
            {t("unitPrice")}
          </label>
          <Input
            id={unitPriceFieldId}
            type="number"
            min={0}
            step={1}
            value={draft.unitPrice ?? ""}
            placeholder="—"
            onChange={(e) =>
              onChange({
                unitPrice:
                  e.target.value === "" ? null : Math.max(0, Math.round(Number(e.target.value))),
              })
            }
            disabled={isBusy}
          />
        </div>
        <div className="space-y-2">
          <label htmlFor={categoryFieldId} className="text-xs text-muted-foreground">
            {ti("category")}
          </label>
          <Select
            id={categoryFieldId}
            value={draft.categoryId ?? ""}
            onChange={(e) => onChange({ categoryId: e.target.value || null })}
            disabled={isBusy}
          >
            <option value="">—</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-2">
          <label htmlFor={storageLocationFieldId} className="text-xs text-muted-foreground">
            {ti("storageLocation")}
          </label>
          <Select
            id={storageLocationFieldId}
            value={draft.storageLocationId ?? ""}
            onChange={(e) => onChange({ storageLocationId: e.target.value || null })}
            disabled={isBusy}
          >
            <option value="">—</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="col-span-2 space-y-2">
          <label htmlFor={expiryDateFieldId} className="text-xs text-muted-foreground">
            {ti("expiryDate")}
          </label>
          <Input
            id={expiryDateFieldId}
            type="date"
            value={draft.expiryDate ?? ""}
            onChange={(e) => onChange({ expiryDate: e.target.value || null })}
            disabled={isBusy}
          />
        </div>
      </div>
    </div>
  );
};
