import { Check, Search, X } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Spinner } from "@/components/atoms/Spinner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useDialogA11y } from "@/hooks/useDialogA11y";
import { formatMenuAmount } from "@/lib/menuFormat";
import { cn } from "@/lib/utils";
import { getLotRemainingAmount, type Item } from "@/types/item";
import type { MenuIngredient } from "@/types/menu";

export interface MenuItemLinkValues {
  item_id: string;
  consume_amount: number;
}

type PickerItem = Pick<
  Item,
  "id" | "name" | "units" | "content_amount" | "content_unit" | "opened_remaining"
>;

interface MenuItemLinkPickerProps {
  open: boolean;
  ingredient: MenuIngredient;
  /** 紐づけ候補の在庫アイテム（未アーカイブ） */
  items: PickerItem[];
  isSaving?: boolean;
  onLink: (values: MenuItemLinkValues) => void;
  onUnlink: () => void;
  onClose: () => void;
}

/** 表示する候補の上限（長いリストで描画が重くならないように） */
const MAX_RESULTS = 50;

const normalize = (value: string) => value.trim().toLowerCase();

/** 選んだアイテムに対する「減らす量」の初期値。食材とアイテムの単位が同じなら量をそのまま使う。 */
const initialConsumeAmount = (ingredient: MenuIngredient, item: PickerItem): string => {
  if (ingredient.item_id === item.id && ingredient.consume_amount !== null) {
    return String(ingredient.consume_amount);
  }
  if (
    ingredient.quantity !== null &&
    ingredient.unit !== null &&
    ingredient.unit === item.content_unit
  ) {
    return String(ingredient.quantity);
  }
  return "";
};

type PickerBodyProps = Omit<MenuItemLinkPickerProps, "open">;

const PickerBody = ({
  ingredient,
  items,
  isSaving = false,
  onLink,
  onUnlink,
  onClose,
}: PickerBodyProps) => {
  const { t } = useTranslation("menu");
  const { t: tCommon } = useTranslation("common");
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const containerRef = useDialogA11y<HTMLDivElement>({
    open: true,
    onClose,
    disableClose: isSaving,
  });

  const initialItem = items.find((item) => item.id === ingredient.item_id) ?? null;
  const [query, setQuery] = useState(initialItem ? "" : ingredient.name);
  const [selectedId, setSelectedId] = useState<string | null>(initialItem?.id ?? null);
  const [amountInput, setAmountInput] = useState(
    initialItem ? initialConsumeAmount(ingredient, initialItem) : "",
  );
  const [error, setError] = useState<string | null>(null);

  const selected = items.find((item) => item.id === selectedId) ?? null;
  const q = normalize(query);
  const results = (
    q === "" ? items : items.filter((item) => normalize(item.name).includes(q))
  ).slice(0, MAX_RESULTS);

  const handleSelect = (item: PickerItem) => {
    setSelectedId(item.id);
    setAmountInput(initialConsumeAmount(ingredient, item));
    setError(null);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    const amount = Number(amountInput.trim());
    if (amountInput.trim() === "" || !Number.isFinite(amount) || amount <= 0) {
      setError(t("consumeAmountInvalid"));
      return;
    }
    onLink({ item_id: selected.id, consume_amount: amount });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end bg-black/50 sm:items-center sm:justify-center"
      onClick={() => !isSaving && onClose()}
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="flex max-h-[85vh] w-full flex-col rounded-t-2xl bg-background p-4 shadow-xl sm:max-w-md sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-2">
          <h2 id={titleId} className="text-lg font-bold">
            {t("linkPickerTitle", { name: ingredient.name })}
          </h2>
          <Button
            variant="ghost"
            size="icon"
            className="h-11 w-11 shrink-0"
            onClick={onClose}
            disabled={isSaving}
            aria-label={tCommon("close")}
          >
            <X className="h-5 w-5" />
          </Button>
        </div>

        <div className="relative mb-2">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={t("linkPickerSearch")}
            placeholder={t("linkPickerSearch")}
            className="h-11 pl-9"
          />
        </div>

        <ul className="min-h-0 flex-1 divide-y overflow-y-auto rounded-md border">
          {results.length === 0 ? (
            <li className="p-4 text-sm text-muted-foreground">{t("linkPickerNoResults")}</li>
          ) : (
            results.map((item) => {
              const isSelected = item.id === selectedId;
              const available = getLotRemainingAmount(
                item.units,
                item.content_amount,
                item.opened_remaining ?? null,
              );
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => handleSelect(item)}
                    className={cn(
                      "flex min-h-11 w-full items-center justify-between gap-2 px-4 py-2 text-left text-sm hover:bg-muted/50",
                      isSelected && "bg-primary/10",
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate font-medium">{item.name}</span>
                    <span
                      className={cn(
                        "shrink-0 text-xs",
                        isSelected ? "text-foreground" : "text-muted-foreground",
                      )}
                    >
                      {t("linkPickerAvailable", {
                        amount: formatMenuAmount(available),
                        unit: item.content_unit,
                      })}
                    </span>
                    {isSelected ? (
                      <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                    ) : null}
                  </button>
                </li>
              );
            })
          )}
        </ul>

        <form onSubmit={handleSubmit} noValidate className="mt-4 space-y-2">
          {selected ? (
            <>
              <p className="text-sm">{t("linkPickerSelected", { name: selected.name })}</p>
              <div className="flex flex-col gap-1">
                <Label htmlFor={`${baseId}-amount`}>
                  {t("consumeAmount", { unit: selected.content_unit })}
                </Label>
                <Input
                  id={`${baseId}-amount`}
                  inputMode="decimal"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  aria-invalid={error !== null}
                  aria-describedby={error ? `${baseId}-error` : undefined}
                  className="h-11"
                />
                {error ? (
                  <p id={`${baseId}-error`} role="alert" className="text-xs text-destructive">
                    {error}
                  </p>
                ) : null}
              </div>
            </>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            {ingredient.item_id !== null ? (
              <Button
                type="button"
                variant="outline"
                className="mr-auto min-h-11"
                onClick={onUnlink}
                disabled={isSaving}
              >
                {t("unlink")}
              </Button>
            ) : null}
            <Button type="submit" className="min-h-11" disabled={!selected || isSaving}>
              {isSaving ? <Spinner className="mr-2 h-4 w-4" /> : null}
              {t("link")}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};

/**
 * 食材を在庫アイテムに紐づけるシート。検索・選択・「在庫から減らす量」の入力・紐づけ解除。
 * props のみで動く表示 molecule（データ取得・更新は呼び出し側）。
 * 開くたびに入力状態を初期化するため、開いている間だけ中身をマウントする。
 */
export const MenuItemLinkPicker = ({ open, ...rest }: MenuItemLinkPickerProps) =>
  open ? <PickerBody {...rest} /> : null;
