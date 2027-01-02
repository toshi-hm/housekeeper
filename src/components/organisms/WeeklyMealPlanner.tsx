import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Skeleton } from "@/components/atoms/Skeleton";
import { ConfirmDialog } from "@/components/molecules/ConfirmDialog";
import { MealSlot } from "@/components/molecules/MealSlot";
import type { MealSlotAssignmentValues } from "@/components/molecules/MealSlotRecipePicker";
import { Button } from "@/components/ui/button";
import { LOTS_KEY } from "@/hooks/useItemLots";
import { useItems } from "@/hooks/useItems";
import { useCategories } from "@/hooks/useMasterData";
import {
  purchasableShortages,
  shortageToShoppingItemInput,
  useExecuteMealPlan,
  useMealPlans,
  useUpsertMealPlan,
} from "@/hooks/useMealPlans";
import { fetchFefoLotByItemId, useRecipes } from "@/hooks/useRecipes";
import { useRecipeSuggestions } from "@/hooks/useRecipeSuggestions";
import { useUpsertShoppingItem } from "@/hooks/useShoppingList";
import { useUserSettings } from "@/hooks/useUserSettings";
import { toLocalDateKey } from "@/lib/dateUtils";
import { useToast } from "@/lib/toast-context";
import { dropExpiryForDailyGoods, getExpiryStatus } from "@/types/item";
import { buildWeekRange, type MealPlanWithRecipe } from "@/types/mealPlan";
import {
  checkRecipeStock,
  rankRecipesByExpiringStock,
  type RecipeShortage,
  type RecipeWithItems,
} from "@/types/recipe";

interface PendingExecution {
  date: string;
  mealPlanId: string;
  recipe: RecipeWithItems;
  shortages: RecipeShortage[];
}

const RECOMMENDATION_LIMIT = 5;

/** 7日分の `MealSlot` を並べる。データ取得・hook呼び出し・在庫確認・
 *  buy/executeのオーケストレーションを持つ（meal-plan.md「画面」節）。 */
export const WeeklyMealPlanner = () => {
  const { t } = useTranslation("mealPlan");
  const { toast } = useToast();

  const range = buildWeekRange();
  const today = toLocalDateKey(new Date());

  const { data: loadedItems } = useItems();
  const rawItems = loadedItems ?? [];
  const { data: categories = [] } = useCategories();
  const { data: recipes = [] } = useRecipes();
  const { data: userSettings } = useUserSettings();
  const warningDays = userSettings?.expiry_warning_days;
  const { slots, isLoading, isLoadingError, refetch } = useMealPlans(range);
  const upsertMealPlan = useUpsertMealPlan();
  const executeMealPlan = useExecuteMealPlan();
  const upsertShoppingItem = useUpsertShoppingItem();

  // カテゴリを食料品→日用品に切り替えた既存アイテムは expiry_date が DB に
  // 残ったままになるため、他画面（ダッシュボード・買い物中モード等）と同じく
  // dropExpiryForDailyGoods で「期限なし」に揃えてから使う。これをせずに raw な
  // items を使うと、日用品が「期限間近の食材」としてレコメンドに混入し、
  // 外部レシピ提案APIにまで商品名が送られてしまう（#1073）。
  const categoryById = Object.fromEntries(categories.map((c) => [c.id, c]));
  const items = dropExpiryForDailyGoods(rawItems, categoryById);

  const itemsById = Object.fromEntries(items.map((item) => [item.id, item]));

  const [editingDate, setEditingDate] = useState<string | null>(null);
  const [addingShoppingListDate, setAddingShoppingListDate] = useState<string | null>(null);
  const [executingDate, setExecutingDate] = useState<string | null>(null);
  const [pendingExecution, setPendingExecution] = useState<PendingExecution | null>(null);

  // 割当済みの全レシピの構成アイテムについて、実消費と同じ基準（FEFOロット単位）で
  // まとめて在庫確認するため、対象アイテムIDの和集合を1回のクエリで取得する
  // （`_auth.recipes.tsx` と同じく `fetchFefoLotByItemId` を再利用）。
  const assignedRecipes = slots
    .map((slot) => slot.plan?.recipe)
    .filter((recipe): recipe is RecipeWithItems => Boolean(recipe));
  const stockCheckItemIds = [
    ...new Set(assignedRecipes.flatMap((recipe) => recipe.items.map((i) => i.item_id))),
  ].sort();
  // LOTS_KEY を接頭辞に含めることで、useExecuteMealPlan の成功時invalidate
  // （queryKey: LOTS_KEY、既存のitem_lots変更時と同じ既定のprefixマッチ）が
  // このクエリも対象にする。専用キーのままだと実行後もここが古いまま残り、
  // 同じ食材を含む他の枠の在庫確認が古い値を表示し続けてしまう（#715 セルフレビュー）。
  const { data: fefoLotByItemId = {} } = useQuery({
    queryKey: [...LOTS_KEY, "meal-plan-fefo", stockCheckItemIds],
    queryFn: () => fetchFefoLotByItemId(stockCheckItemIds),
    enabled: stockCheckItemIds.length > 0,
    staleTime: 30_000,
  });

  // 空き枠向けレコメンド。対象は「期限間近の在庫」全般でありスロットの日付には
  // 依存しないため、週内の全空き枠で共通の結果を使い回す。
  const urgentItems = items.filter((item) => {
    const status = getExpiryStatus(item.expiry_date, warningDays);
    return (status === "expired" || status === "expiring-soon") && item.units > 0;
  });
  const internalCandidates = rankRecipesByExpiringStock(recipes, itemsById, warningDays).slice(
    0,
    RECOMMENDATION_LIMIT,
  );
  const externalSuggestItemNames =
    internalCandidates.length === 0
      ? urgentItems.slice(0, RECOMMENDATION_LIMIT).map((i) => i.name)
      : [];
  const { data: externalSuggestions = [], isLoading: isLoadingExternal } =
    useRecipeSuggestions(externalSuggestItemNames);

  const stockCheckFor = (plan: MealPlanWithRecipe | null) => {
    // アイテムを取得するまでは、全材料が「削除済み」に見えてしまう。
    if (!plan?.recipe || !loadedItems) return null;
    return checkRecipeStock(plan.recipe.items, itemsById, fefoLotByItemId);
  };

  const handleSaveAssignment = (date: string, values: MealSlotAssignmentValues) => {
    upsertMealPlan.mutate(
      { planned_date: date, recipe_id: values.recipe_id, note: values.note },
      { onSuccess: () => setEditingDate(null) },
    );
  };

  const handleUnassign = (date: string) => {
    upsertMealPlan.mutate({ planned_date: date, recipe_id: null, note: null });
  };

  const handleAssignRecommended = (date: string, recipeId: string) => {
    upsertMealPlan.mutate({ planned_date: date, recipe_id: recipeId, note: null });
  };

  const handleAddMissingToShoppingList = async (date: string, shortages: RecipeShortage[]) => {
    setAddingShoppingListDate(date);
    // ベストエフォート方針（consumption-purchase.mdのレシピ実行と同じ）のため、
    // 1件の失敗が他の追加をブロックしないよう並列実行する (#715 セルフレビュー)。
    const results = await Promise.allSettled(
      purchasableShortages(shortages).map((shortage) =>
        upsertShoppingItem.mutateAsync(shortageToShoppingItemInput(shortage)),
      ),
    );
    const succeeded = results.filter((r) => r.status === "fulfilled").length;
    const failed = results.filter((r) => r.status === "rejected").length;
    setAddingShoppingListDate(null);
    if (failed === 0) {
      toast(t("addedToShoppingList", { count: succeeded }), "success");
    } else {
      toast(t("addToShoppingListPartialFailure", { succeeded, failed }), "warning");
    }
  };

  const runExecute = async (
    date: string,
    mealPlanId: string,
    recipe: RecipeWithItems,
    force: boolean,
  ) => {
    setExecutingDate(date);
    try {
      const result = await executeMealPlan.mutateAsync({ mealPlanId, recipe, itemsById, force });
      if (result.status === "blocked") {
        setPendingExecution({ date, mealPlanId, recipe, shortages: result.shortages });
        return;
      }
      setPendingExecution(null);
      if (result.failedItemIds.length > 0) {
        toast(t("executeFailed", { count: result.failedItemIds.length }), "warning");
      } else if (result.skippedItemIds.length > 0) {
        toast(
          t("executePartial", {
            consumed: result.consumedItemIds.length,
            skipped: result.skippedItemIds.length,
          }),
          "warning",
        );
      } else {
        toast(t("executeSuccess"), "success");
      }
    } catch {
      // Error toast is handled by useExecuteMealPlan.onError
    } finally {
      setExecutingDate(null);
    }
  };

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 7 }).map((_, i) => (
          <Skeleton key={i} className="h-32 w-full rounded-lg" />
        ))}
      </div>
    );
  }

  if (isLoadingError) {
    return (
      <div
        role="alert"
        className="space-y-4 rounded-lg border border-destructive p-4 text-sm text-destructive"
      >
        <p>{t("loadError")}</p>
        <Button variant="outline" className="min-h-11" onClick={() => void refetch()}>
          {t("common:retry")}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {slots.map(({ date, plan }) => (
          <MealSlot
            key={date}
            date={date}
            isToday={date === today}
            plan={plan}
            isEditing={editingDate === date}
            availableRecipes={recipes}
            isSaving={upsertMealPlan.isPending}
            stockCheck={stockCheckFor(plan)}
            isAddingToShoppingList={addingShoppingListDate === date}
            isExecuting={executingDate === date}
            recommendation={
              // 割り当てたレシピが削除された行は、レシピもメモも空のまま残る（#1531）。
              plan?.recipe || plan?.note
                ? null
                : { internalCandidates, externalSuggestions, isLoadingExternal }
            }
            onStartEdit={() => setEditingDate(date)}
            onCancelEdit={() => setEditingDate(null)}
            onSaveAssignment={(values) => handleSaveAssignment(date, values)}
            onUnassign={() => handleUnassign(date)}
            onAddMissingToShoppingList={() =>
              void handleAddMissingToShoppingList(date, stockCheckFor(plan)?.shortages ?? [])
            }
            onExecute={() => {
              if (!plan?.id || !plan.recipe) return;
              void runExecute(date, plan.id, plan.recipe, false);
            }}
            onAssignRecommendedRecipe={(recipeId) => handleAssignRecommended(date, recipeId)}
          />
        ))}
      </div>

      <ConfirmDialog
        open={pendingExecution !== null}
        title={t("stockShortageTitle")}
        message={t("stockShortageMessage")}
        confirmLabel={t("executeAnyway")}
        variant="default"
        isConfirming={executingDate === pendingExecution?.date}
        onConfirm={() => {
          if (!pendingExecution) return;
          void runExecute(
            pendingExecution.date,
            pendingExecution.mealPlanId,
            pendingExecution.recipe,
            true,
          );
        }}
        onCancel={() => setPendingExecution(null)}
      />
    </div>
  );
};
