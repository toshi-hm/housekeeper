import { createFileRoute, useNavigate, useSearch } from "@tanstack/react-router";
import { FileJson, UtensilsCrossed } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { z } from "zod";

import { DailyMenuView } from "@/components/organisms/DailyMenuView";
import { MenuImportDialog } from "@/components/organisms/MenuImportDialog";
import { Button } from "@/components/ui/button";
import { useTodayJst } from "@/hooks/useTodayJst";
import { isValidDateKey } from "@/lib/menuFormat";

/** `?date=YYYY-MM-DD`。省略・不正な値は undefined（= 今日、JST）にする。 */
export const menuSearchSchema = z.object({
  date: z
    .string()
    .refine((value) => isValidDateKey(value))
    .optional()
    .catch(undefined),
});

export const MenuPage = () => {
  const { t } = useTranslation("menu");
  // テストでは別の route id で組み立てるため strict: false で読み、同じスキーマで検証し直す
  const search = menuSearchSchema.parse(useSearch({ strict: false }));
  const navigate = useNavigate();
  const [importOpen, setImportOpen] = useState(false);

  // 開いたまま日付をまたいでも「今日」を更新する（#1335）
  const today = useTodayJst();
  const date = search.date ?? today;

  const goTo = (next: string) => {
    void navigate({
      to: "/menu",
      search: { date: next === today ? undefined : next },
      replace: true,
    });
  };

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          <UtensilsCrossed className="h-6 w-6" aria-hidden="true" />
          {t("title")}
        </h1>
        <Button variant="outline" className="min-h-11" onClick={() => setImportOpen(true)}>
          <FileJson className="mr-2 h-4 w-4" aria-hidden="true" />
          {t("import")}
        </Button>
      </div>

      <DailyMenuView date={date} today={today} onDateChange={goTo} />

      <MenuImportDialog open={importOpen} onClose={() => setImportOpen(false)} onImported={goTo} />
    </div>
  );
};

export const Route = createFileRoute("/_auth/menu")({
  validateSearch: menuSearchSchema,
  component: MenuPage,
});
