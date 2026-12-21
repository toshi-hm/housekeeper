import { ShoppingCart, X } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Spinner } from "@/components/atoms/Spinner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDialogA11y } from "@/hooks/useDialogA11y";
import {
  isDefaultSelectedCandidate,
  MAX_MENU_SHOPPING_UNITS,
  type MenuShoppingCandidate,
  type MenuShoppingReason,
  normalizeMenuShoppingUnits,
} from "@/lib/menuShopping";
import { cn } from "@/lib/utils";

interface MenuShoppingSheetProps {
  open: boolean;
  /** レシピ名（見出しに使う） */
  recipeName: string;
  /** 見出しを差し替える（1 日分をまとめて追加するとき。#1347） */
  title?: string;
  candidates: MenuShoppingCandidate[];
  isSaving?: boolean;
  /** 選んだ候補を編集後の数量で買い物リストへ追加する */
  onSubmit: (items: MenuShoppingCandidate[]) => void;
  onClose: () => void;
}

const REASON_KEY = {
  short: "shoppingReasonShort",
  missing: "shoppingReasonMissing",
  unlinked: "shoppingReasonUnlinked",
} as const satisfies Record<MenuShoppingReason, string>;

type SheetBodyProps = Omit<MenuShoppingSheetProps, "open">;

const SheetBody = ({
  recipeName,
  title,
  candidates,
  isSaving = false,
  onSubmit,
  onClose,
}: SheetBodyProps) => {
  const { t, i18n } = useTranslation("menu");
  const { t: tCommon } = useTranslation("common");
  const recipeNameList = new Intl.ListFormat(i18n.language, {
    style: "narrow",
    type: "conjunction",
  });
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const descriptionId = `${baseId}-description`;
  const containerRef = useDialogA11y<HTMLDivElement>({
    open: true,
    onClose,
    disableClose: isSaving,
  });
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set(candidates.filter(isDefaultSelectedCandidate).map((c) => c.key)),
  );
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  // 開いている間に候補が変わったとき（在庫・ロット・献立の再取得）、初めて出た候補だけ既定の選択を足す。
  // 一度出た候補はユーザーの選択を優先し、外したものを選び直さない（#1360）
  const [knownKeys, setKnownKeys] = useState<ReadonlySet<string>>(
    () => new Set(candidates.map((c) => c.key)),
  );
  const newCandidates = candidates.filter((c) => !knownKeys.has(c.key));
  if (newCandidates.length > 0) {
    setKnownKeys((prev) => new Set([...prev, ...newCandidates.map((c) => c.key)]));
    const newDefaults = newCandidates.filter(isDefaultSelectedCandidate).map((c) => c.key);
    if (newDefaults.length > 0) setSelected((prev) => new Set([...prev, ...newDefaults]));
  }

  const toggle = (key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    // 追加済みの候補は選べないが、念のため除く
    const items = candidates
      .filter((c) => !c.alreadyPlanned && selected.has(c.key))
      .map((c) => ({
        ...c,
        desiredUnits: normalizeMenuShoppingUnits(Number(quantities[c.key] ?? c.desiredUnits)),
      }));
    if (!isSaving && items.length > 0) onSubmit(items);
  };

  const selectedCount = candidates.filter((c) => !c.alreadyPlanned && selected.has(c.key)).length;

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
        aria-describedby={descriptionId}
        tabIndex={-1}
        className="flex max-h-[85vh] w-full flex-col rounded-t-2xl bg-background p-4 shadow-xl sm:max-w-md sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-2 flex items-start justify-between gap-2">
          <h2 id={titleId} className="text-lg font-bold">
            {title ?? t("shoppingSheetTitle", { name: recipeName })}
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
        <p id={descriptionId} className="mb-4 text-sm text-muted-foreground">
          {t("shoppingSheetDescription")}
        </p>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <fieldset className="min-h-0 flex-1 overflow-y-auto">
            <legend className="sr-only">{t("shoppingSheetLegend")}</legend>
            <ul className="divide-y rounded-md border">
              {candidates.map((candidate) => {
                const inputId = `${baseId}-${candidate.key}`;
                const checked = !candidate.alreadyPlanned && selected.has(candidate.key);
                return (
                  <li key={candidate.key}>
                    <label
                      htmlFor={inputId}
                      className={cn(
                        "flex min-h-11 w-full items-center gap-3 px-4 py-2 text-sm",
                        candidate.alreadyPlanned
                          ? "cursor-not-allowed text-muted-foreground"
                          : "cursor-pointer hover:bg-muted/50",
                      )}
                    >
                      <input
                        id={inputId}
                        type="checkbox"
                        className="h-5 w-5 shrink-0 accent-primary"
                        checked={checked}
                        disabled={candidate.alreadyPlanned || isSaving}
                        onChange={() => toggle(candidate.key)}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{candidate.name}</span>
                        {candidate.recipeNames && candidate.recipeNames.length > 0 ? (
                          <span className="block truncate text-xs text-muted-foreground">
                            {recipeNameList.format(candidate.recipeNames)}
                          </span>
                        ) : null}
                      </span>
                      <span
                        className={cn(
                          "shrink-0 rounded-full px-2 py-0.5 text-xs font-medium",
                          candidate.alreadyPlanned
                            ? "bg-muted text-muted-foreground"
                            : candidate.reason === "unlinked"
                              ? "bg-muted text-foreground"
                              : "bg-destructive/10 text-destructive",
                        )}
                      >
                        {candidate.alreadyPlanned
                          ? t("shoppingAlreadyPlanned")
                          : t(REASON_KEY[candidate.reason])}
                      </span>
                    </label>
                    <div className="flex items-center justify-end gap-2 px-4 pb-2">
                      <label htmlFor={`${inputId}-quantity`} className="text-sm">
                        {t("shoppingQuantity")}
                      </label>
                      <Input
                        id={`${inputId}-quantity`}
                        aria-label={t("shoppingQuantityFor", { name: candidate.name })}
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={MAX_MENU_SHOPPING_UNITS}
                        step={1}
                        className="min-h-11 w-24"
                        value={quantities[candidate.key] ?? candidate.desiredUnits}
                        disabled={!checked || isSaving}
                        onChange={(e) => {
                          const value = e.currentTarget.value;
                          setQuantities((prev) => ({ ...prev, [candidate.key]: value }));
                        }}
                        onBlur={(e) => {
                          const value = String(
                            normalizeMenuShoppingUnits(Number(e.currentTarget.value)),
                          );
                          setQuantities((prev) =>
                            candidate.key in prev ? { ...prev, [candidate.key]: value } : prev,
                          );
                        }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          </fieldset>
          <div className="flex justify-end gap-2 pt-4">
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={onClose}
              disabled={isSaving}
            >
              {tCommon("cancel")}
            </Button>
            <Button type="submit" className="min-h-11" disabled={selectedCount === 0 || isSaving}>
              {isSaving ? (
                <Spinner className="mr-2 h-4 w-4" />
              ) : (
                <ShoppingCart className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              {t("shoppingSheetSubmit", { count: selectedCount })}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};

/**
 * 献立の不足食材を選んで買い物リストへ追加するシート（#1336）。
 * 不足・在庫削除済みの食材は最初から選択し、未紐づけの食材（調味料など）は選択しない。
 * すでに買い物リストにある食材は「追加済み」として選べない。
 * props のみで動く表示 molecule。開くたびに選択状態を初期化するため、開いている間だけ中身をマウントする。
 */
export const MenuShoppingSheet = ({ open, ...rest }: MenuShoppingSheetProps) =>
  open ? <SheetBody {...rest} /> : null;
