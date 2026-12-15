import { useQuery } from "@tanstack/react-query";
import { ShoppingCart } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { MenuShoppingSheet } from "@/components/molecules/MenuShoppingSheet";
import { Button } from "@/components/ui/button";
import { menuFefoLotsQueryKey, useAddMenuShoppingItems } from "@/hooks/useMenus";
import { fetchFefoLotByItemId } from "@/hooks/useRecipes";
import { useShoppingList } from "@/hooks/useShoppingList";
import { formatMenuDate } from "@/lib/menuFormat";
import {
  buildDailyMenuShoppingCandidates,
  buildPeriodMenuShoppingCandidates,
} from "@/lib/menuShopping";
import { sumConsumeAmountByItemId } from "@/lib/menuStock";
import { useToast } from "@/lib/toast-context";
import type { Item } from "@/types/item";
import type { MenuRecipe } from "@/types/menu";

interface DailyMenuShoppingProps {
  /** 表示中の日付（YYYY-MM-DD） */
  date: string;
  /** その日の全レシピ（朝・昼・夜） */
  recipes: MenuRecipe[];
  /** 在庫アイテム（未アーカイブ） */
  items: Item[];
  /** 在庫一覧を取得済みか。取得前は削除済み判定ができないためボタンを出さない */
  itemsLoaded: boolean;
  /**
   * 期間（複数日）の献立をまとめるとき（#1350）。ボタン・シート見出し・メモの文言を差し替え、
   * 候補のレシピ名に日付を付ける。省略時は `date` の 1 日分として表示する。
   */
  period?: MenuShoppingPeriodLabels;
}

interface MenuShoppingPeriodLabels {
  buttonLabel: string;
  sheetTitle: string;
  note: string;
}

/**
 * 1 日分の献立の不足食材をまとめて買い物リストへ追加するボタンとシート（#1347、agent-menu.md §2.1）。
 * 「作った」記録のないレシピの食材を日単位で合算して不足を判定し、候補が 1 件以上あるときだけボタンを出す。
 */
export const DailyMenuShopping = ({
  date,
  recipes,
  items,
  itemsLoaded,
  period,
}: DailyMenuShoppingProps) => {
  const { t, i18n } = useTranslation("menu");
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const addShoppingItems = useAddMenuShoppingItems();

  const pendingRecipes = recipes.filter((recipe) => recipe.cooked_at === null);
  const hasPendingRecipes = pendingRecipes.length > 0;
  const { data: plannedShoppingItems, isSuccess: isShoppingLoaded } = useShoppingList("planned", {
    enabled: hasPendingRecipes,
  });
  // 不足判定は「作った」と同じく FEFO ロット 1 件の残量で行う（#1346）。
  // MenuRecipeCard と同じキーにして、「作った」後の LOTS_KEY の invalidate で取り直す
  const stockCheckItemIds = [
    ...sumConsumeAmountByItemId(pendingRecipes.flatMap((recipe) => recipe.ingredients)).keys(),
  ].sort();
  const {
    data: fefoLotByItemId,
    isSuccess: isFefoLoaded,
    isError: isFefoError,
  } = useQuery({
    queryKey: menuFefoLotsQueryKey(stockCheckItemIds),
    queryFn: () => fetchFefoLotByItemId(stockCheckItemIds),
    enabled: stockCheckItemIds.length > 0,
    staleTime: 30_000,
  });

  const ready =
    hasPendingRecipes &&
    itemsLoaded &&
    isShoppingLoaded &&
    // 取得に失敗したときは MenuRecipeCard と同じく集計在庫で判定する（ボタンを消さない）
    (stockCheckItemIds.length === 0 || isFefoLoaded || isFefoError);
  const itemsById: Record<string, Item | undefined> = Object.fromEntries(
    items.map((item) => [item.id, item]),
  );
  const buildCandidates = () =>
    period
      ? buildPeriodMenuShoppingCandidates(
          pendingRecipes,
          itemsById,
          plannedShoppingItems ?? [],
          fefoLotByItemId ?? {},
          (dateKey) => formatMenuDate(dateKey, i18n.language),
        )
      : buildDailyMenuShoppingCandidates(
          pendingRecipes,
          itemsById,
          plannedShoppingItems ?? [],
          fefoLotByItemId ?? {},
        );
  const candidates = ready ? buildCandidates() : [];

  // 候補が無くなったらシートを閉じた状態に戻す。open が残ると、候補が戻ったときに勝手に開くため（#1360）
  if (candidates.length === 0) {
    if (open) setOpen(false);
    return null;
  }

  const dateLabel = formatMenuDate(date, i18n.language);
  const note = period?.note ?? t("shoppingNoteDay", { date: dateLabel });

  const handleSubmit = async (keys: string[]) => {
    const keySet = new Set(keys);
    const targets = candidates
      .filter((candidate) => keySet.has(candidate.key))
      .map((candidate) => ({ name: candidate.name, linkedItemId: candidate.linkedItemId }));
    try {
      const result = await addShoppingItems.mutateAsync({
        items: targets,
        note,
      });
      // 失敗分があれば開いたままにする（MenuRecipeCard と同じ）
      if (result.failed === 0) setOpen(false);
      if (result.added > 0) toast(t("shoppingAddSuccess", { count: result.added }), "success");
      if (result.failed > 0) toast(t("shoppingAddFailed", { count: result.failed }), "warning");
    } catch {
      // エラー toast は useAddMenuShoppingItems.onError が出す
    }
  };

  return (
    <>
      <Button
        variant="outline"
        className="h-auto min-h-11 w-full whitespace-normal"
        onClick={() => setOpen(true)}
      >
        <ShoppingCart className="mr-2 h-4 w-4" aria-hidden="true" />
        {period?.buttonLabel ?? t("addDayToShopping")}
      </Button>
      <MenuShoppingSheet
        open={open}
        recipeName=""
        title={period?.sheetTitle ?? t("shoppingDaySheetTitle", { date: dateLabel })}
        candidates={candidates}
        isSaving={addShoppingItems.isPending}
        onSubmit={(keys) => void handleSubmit(keys)}
        onClose={() => setOpen(false)}
      />
    </>
  );
};
