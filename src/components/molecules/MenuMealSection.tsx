import { CloudSun, Moon, Sun } from "lucide-react";
import { type ReactNode, useId } from "react";
import { useTranslation } from "react-i18next";

import type { MealSlot } from "@/types/menu";

interface MenuMealSectionProps {
  slot: MealSlot;
  /** 枠にレシピが 1 件もないとき true（「登録なし」を表示する） */
  isEmpty: boolean;
  /** レシピカード列 */
  children?: ReactNode;
}

const SLOT_LABEL_KEY = {
  breakfast: "slotBreakfast",
  lunch: "slotLunch",
  dinner: "slotDinner",
} as const satisfies Record<MealSlot, string>;

const SLOT_ICON = {
  breakfast: Sun,
  lunch: CloudSun,
  dinner: Moon,
} as const satisfies Record<MealSlot, typeof Sun>;

/** 朝・昼・夜の 1 枠。見出し付きの section で、空なら「登録なし」を出す。 */
export const MenuMealSection = ({ slot, isEmpty, children }: MenuMealSectionProps) => {
  const { t } = useTranslation("menu");
  const headingId = useId();
  const Icon = SLOT_ICON[slot];

  return (
    <section aria-labelledby={headingId} className="space-y-2">
      <h2 id={headingId} className="flex items-center gap-2 text-sm font-semibold">
        <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        {t(SLOT_LABEL_KEY[slot])}
      </h2>
      {isEmpty ? (
        <p className="pl-6 text-sm text-muted-foreground">{t("slotEmpty")}</p>
      ) : (
        <div className="space-y-2">{children}</div>
      )}
    </section>
  );
};
