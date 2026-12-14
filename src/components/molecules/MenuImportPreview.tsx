import { TriangleAlert } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { formatMenuDate } from "@/lib/menuFormat";
import { type MenuImportReplacements, menuImportSlotKey } from "@/lib/menuImport";
import { MEAL_SLOTS, type MealSlot, type MenuImportPayload } from "@/types/menu";

interface MenuImportPreviewProps {
  payload: MenuImportPayload;
  /**
   * 置き換わる既存レシピの集計（#1354）。確認中は null。
   * 確認に失敗したときは `checkFailed` を true にする（null のままでよい）。
   */
  replacements: MenuImportReplacements | null;
  checkFailed?: boolean;
}

const SLOT_LABEL_KEY = {
  breakfast: "slotBreakfast",
  lunch: "slotLunch",
  dinner: "slotDinner",
} as const satisfies Record<MealSlot, string>;

/**
 * 献立の取り込みプレビュー（agent-menu.md §2.4）。日付・枠・料理名に加えて、
 * 書いた枠で削除される既存レシピ（作った記録・写真の有無も）を示す。props のみで動く表示 molecule。
 */
export const MenuImportPreview = ({
  payload,
  replacements,
  checkFailed = false,
}: MenuImportPreviewProps) => {
  const { t, i18n } = useTranslation("menu");
  const headingId = useId();
  const total = replacements?.total;

  return (
    <section aria-labelledby={headingId} className="space-y-2">
      <h3 id={headingId} className="text-sm font-semibold">
        {t("importPreview")}
      </h3>

      {checkFailed ? (
        <p className="flex items-start gap-2 rounded-md border border-destructive p-2 text-sm text-destructive">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {t("importReplaceCheckFailed")}
        </p>
      ) : replacements === null ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("importReplaceChecking")}
        </p>
      ) : total && total.recipes > 0 ? (
        <p className="flex items-start gap-2 rounded-md border border-destructive p-2 text-sm text-destructive">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {t("importReplaceSummary", { count: total.recipes })}
        </p>
      ) : null}

      <ul className="space-y-2 text-sm">
        {payload.days.map((day) => (
          <li key={day.date} className="rounded-md border p-2">
            <p className="font-medium">{formatMenuDate(day.date, i18n.language)}</p>
            <ul className="mt-1 space-y-0.5">
              {MEAL_SLOTS.filter((slot) => day.meals[slot] !== undefined).map((slot) => {
                const recipes = day.meals[slot] ?? [];
                const replaced = replacements?.bySlot[menuImportSlotKey(day.date, slot)];
                return (
                  <li key={slot}>
                    <span className="text-muted-foreground">{t(SLOT_LABEL_KEY[slot])}:</span>{" "}
                    {recipes.length === 0
                      ? t("importPreviewEmptySlot")
                      : recipes.map((recipe) => recipe.name).join("、")}
                    {replaced ? (
                      <span className="block text-xs text-destructive">
                        {[
                          t("importReplaceSlot", { count: replaced.recipes }),
                          replaced.cooked > 0
                            ? t("importReplaceCooked", { count: replaced.cooked })
                            : null,
                          replaced.withImage > 0
                            ? t("importReplaceImages", { count: replaced.withImage })
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
};
