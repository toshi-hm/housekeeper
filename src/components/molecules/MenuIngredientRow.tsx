import { Check, Link2, Pencil, X } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Spinner } from "@/components/atoms/Spinner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMenuAmount } from "@/lib/menuFormat";
import { cn } from "@/lib/utils";
import { getLotRemainingAmount, type Item } from "@/types/item";
import type { MenuIngredient } from "@/types/menu";

interface MenuIngredientQuantityValues {
  quantity: number | null;
  unit: string | null;
}

interface MenuIngredientRowProps {
  ingredient: MenuIngredient;
  /** `ingredient.item_id` に対応する在庫アイテム（未取得・未紐づけなら undefined） */
  linkedItem?: Pick<
    Item,
    "name" | "units" | "content_amount" | "content_unit" | "opened_remaining"
  >;
  /** 紐づけ先の在庫が削除済み（在庫一覧に無い）。在庫一覧の取得前は false にする（#1334） */
  isLinkedItemMissing?: boolean;
  /**
   * 同じレシピ内で同じ在庫アイテムを使う食材の減らす量の合計（#1341）。
   * 省略時はこの食材の `consume_amount` だけで在庫の足りる/不足を判定する。
   */
  requiredAmount?: number;
  /**
   * 「作った」で実際に減らせる残量（FEFO ロット 1 件の残量。#1346）。
   * 省略時は在庫アイテムの集計値（`units` / `opened_remaining`）から計算する。
   */
  availableAmount?: number;
  /**
   * 「作った」で減らすロット（FEFO）を取得中。取得前に集計在庫で「足りる / 不足」を
   * 出すと、取得後に食い違って切り替わるため、確認中として表示する（#1353）。
   */
  isStockChecking?: boolean;
  isSaving?: boolean;
  onSaveQuantity: (values: MenuIngredientQuantityValues) => void;
  onOpenLinkPicker: () => void;
}

const UNIT_MAX_LENGTH = 20;

type StockStatus = "enough" | "short" | "unknown" | "checking";

const STOCK_STATUS_KEY = {
  enough: "stockEnough",
  short: "stockShort",
  unknown: "stockUnknown",
  checking: "stockChecking",
} as const satisfies Record<StockStatus, string>;

const resolveStockStatus = (
  ingredient: MenuIngredient,
  item: NonNullable<MenuIngredientRowProps["linkedItem"]>,
  requiredAmount: number | undefined,
  availableAmount: number | undefined,
  isStockChecking: boolean,
): StockStatus => {
  if (ingredient.consume_amount === null) return "unknown";
  if (isStockChecking) return "checking";
  const available =
    availableAmount ??
    getLotRemainingAmount(item.units, item.content_amount, item.opened_remaining ?? null);
  // 同じ在庫を使う他の食材の分も合わせて足りるか（「作った」の checkRecipeStock と揃える）
  const required = Math.max(requiredAmount ?? 0, ingredient.consume_amount);
  return available >= required ? "enough" : "short";
};

/** 食材 1 行。量のインライン編集・在庫の紐づけ状態の表示・ピッカーを開くボタンを持つ。 */
export const MenuIngredientRow = ({
  ingredient,
  linkedItem,
  isLinkedItemMissing = false,
  requiredAmount,
  availableAmount,
  isStockChecking = false,
  isSaving = false,
  onSaveQuantity,
  onOpenLinkPicker,
}: MenuIngredientRowProps) => {
  const { t } = useTranslation("menu");
  const { t: tCommon } = useTranslation("common");
  const formId = useId();
  const [isEditing, setIsEditing] = useState(false);
  const [quantityInput, setQuantityInput] = useState("");
  const [unitInput, setUnitInput] = useState("");
  const [error, setError] = useState<string | null>(null);

  const startEdit = () => {
    setQuantityInput(ingredient.quantity === null ? "" : String(ingredient.quantity));
    setUnitInput(ingredient.unit ?? "");
    setError(null);
    setIsEditing(true);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = quantityInput.trim();
    const quantity = trimmed === "" ? null : Number(trimmed);
    if (quantity !== null && (!Number.isFinite(quantity) || quantity <= 0)) {
      setError(t("quantityInvalid"));
      return;
    }
    const unit = unitInput.trim();
    onSaveQuantity({ quantity, unit: unit === "" ? null : unit });
    setIsEditing(false);
  };

  const isLinked = ingredient.item_id !== null;
  const status =
    isLinked && linkedItem
      ? resolveStockStatus(ingredient, linkedItem, requiredAmount, availableAmount, isStockChecking)
      : null;
  const amountText = [
    ingredient.quantity === null ? null : formatMenuAmount(ingredient.quantity),
    ingredient.unit,
  ]
    .filter(Boolean)
    .join(" ");

  if (isEditing) {
    return (
      <li className="py-2">
        <form
          onSubmit={handleSubmit}
          noValidate
          className="flex flex-wrap items-end gap-2"
          aria-label={t("editQuantity", { name: ingredient.name })}
        >
          <span className="w-full text-sm font-medium">{ingredient.name}</span>
          <div className="flex w-24 flex-col gap-1">
            <Label htmlFor={`${formId}-quantity`}>{t("quantity")}</Label>
            <Input
              id={`${formId}-quantity`}
              inputMode="decimal"
              value={quantityInput}
              onChange={(e) => setQuantityInput(e.target.value)}
              aria-invalid={error !== null}
              aria-describedby={error ? `${formId}-error` : undefined}
              className="h-11"
            />
          </div>
          <div className="flex w-24 flex-col gap-1">
            <Label htmlFor={`${formId}-unit`}>{t("unit")}</Label>
            <Input
              id={`${formId}-unit`}
              value={unitInput}
              maxLength={UNIT_MAX_LENGTH}
              onChange={(e) => setUnitInput(e.target.value)}
              className="h-11"
            />
          </div>
          <Button
            type="submit"
            size="icon"
            className="h-11 w-11"
            aria-label={tCommon("save")}
            disabled={isSaving}
          >
            <Check className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-11 w-11"
            aria-label={tCommon("cancel")}
            onClick={() => setIsEditing(false)}
          >
            <X className="h-4 w-4" />
          </Button>
          {error ? (
            <p id={`${formId}-error`} role="alert" className="w-full text-xs text-destructive">
              {error}
            </p>
          ) : null}
        </form>
      </li>
    );
  }

  return (
    <li className="flex items-center gap-2 py-1">
      <div className="min-w-0 flex-1">
        <p className="text-sm">
          <span className="font-medium">{ingredient.name}</span>
          {amountText ? <span className="ml-2 text-muted-foreground">{amountText}</span> : null}
        </p>
        {isLinked && linkedItem && ingredient.consume_amount !== null ? (
          <p className="text-xs text-muted-foreground">
            {t("deductAmount", {
              amount: formatMenuAmount(ingredient.consume_amount),
              unit: linkedItem.content_unit,
            })}
          </p>
        ) : null}
        {isLinked ? (
          <button
            type="button"
            onClick={onOpenLinkPicker}
            aria-label={[
              isLinkedItemMissing
                ? t("linkedItemMissing")
                : t("linkedItem", { name: linkedItem?.name ?? "—" }),
              status ? t(STOCK_STATUS_KEY[status]) : null,
              t("changeLink", { name: ingredient.name }),
            ]
              .filter(Boolean)
              .join(" ")}
            className="mt-0.5 inline-flex min-h-11 items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <Link2 className="h-3 w-3" aria-hidden="true" />
            {isLinkedItemMissing ? (
              <span className="rounded-full bg-destructive/10 px-2 py-0.5 font-medium text-destructive">
                {t("linkedItemMissing")}
              </span>
            ) : (
              <span>{t("linkedItem", { name: linkedItem?.name ?? "—" })}</span>
            )}
            {status ? (
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 font-medium",
                  status === "enough" && "bg-green-500/10 text-green-700 dark:text-green-400",
                  status === "short" && "bg-destructive/10 text-destructive",
                  status === "unknown" && "bg-warning text-warning-foreground",
                  status === "checking" && "bg-muted text-foreground",
                )}
              >
                {t(STOCK_STATUS_KEY[status])}
              </span>
            ) : null}
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenLinkPicker}
            className="mt-0.5 inline-flex min-h-11 items-center gap-1 text-xs text-primary hover:underline"
          >
            <Link2 className="h-3 w-3" aria-hidden="true" />
            {t("linkToStock")}
          </button>
        )}
      </div>
      <Button
        variant="ghost"
        size="icon"
        className="h-11 w-11 shrink-0"
        onClick={startEdit}
        disabled={isSaving}
        aria-label={t("editQuantity", { name: ingredient.name })}
      >
        {isSaving ? <Spinner className="h-4 w-4" /> : <Pencil className="h-4 w-4" />}
      </Button>
    </li>
  );
};
