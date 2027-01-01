import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChefHat, ChevronDown, ShoppingCart, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { MenuRecipeImage } from "@/components/atoms/MenuRecipeImage";
import { Spinner } from "@/components/atoms/Spinner";
import { ConfirmDialog } from "@/components/molecules/ConfirmDialog";
import { ImageUploader } from "@/components/molecules/ImageUploader";
import { MenuIngredientRow } from "@/components/molecules/MenuIngredientRow";
import {
  MenuItemLinkPicker,
  type MenuItemLinkValues,
} from "@/components/molecules/MenuItemLinkPicker";
import { MenuShoppingSheet } from "@/components/molecules/MenuShoppingSheet";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ConsumeItemUndo } from "@/hooks/useConsumeItem";
import {
  useDeleteMenuRecipeImage,
  useSignedMenuRecipeImage,
  useUploadMenuRecipeImage,
} from "@/hooks/useMenuRecipeImage";
import {
  invalidateAfterMenuCook,
  MenuCookConflictError,
  menuFefoLotsQueryKey,
  undoCookMenuRecipe,
  type UpdateMenuIngredientInput,
  useAddMenuShoppingItems,
  useCookMenuRecipe,
  useDeleteMenuRecipe,
  useUpdateMenuIngredient,
} from "@/hooks/useMenus";
import { fetchFefoLotByItemId } from "@/hooks/useRecipes";
import { useShoppingList } from "@/hooks/useShoppingList";
import { useUndoableAction } from "@/hooks/useUndoableAction";
import { formatMenuAmount, formatMenuDateTime } from "@/lib/menuFormat";
import { buildMenuShoppingCandidates, type MenuShoppingCandidate } from "@/lib/menuShopping";
import { sumConsumeAmountByItemId } from "@/lib/menuStock";
import { ConcurrentUpdateError, OfflineError } from "@/lib/requireOnline";
import { useToast } from "@/lib/toast-context";
import { cn } from "@/lib/utils";
import type { Item } from "@/types/item";
import type { MenuIngredient, MenuRecipe } from "@/types/menu";
import { getConsumableAmount, type RecipeShortage } from "@/types/recipe";

interface MenuRecipeCardProps {
  recipe: MenuRecipe;
  /** 在庫アイテム（未アーカイブ）。紐づけ表示・在庫確認・ピッカーの候補に使う */
  items: Item[];
  /** 在庫一覧を取得済みか。取得前は削除済み判定をせず「作った」も押せない（#1334） */
  itemsLoaded?: boolean;
  /** 最初から展開しておくか */
  defaultExpanded?: boolean;
}

interface CookUndoPayload {
  consumeUndos: ConsumeItemUndo[];
  consumedItemIds: string[];
  previousCookedAt: string | null;
}

/** 「作った」直後に取り消せる時間（#1342） */
const COOK_UNDO_DURATION_MS = 8000;

type PendingDialog =
  | { kind: "delete" }
  | { kind: "deleteImage" }
  /** cookedAt は、ほかの端末の記録が画面に反映される前に確認を出すときだけ渡す（#1463） */
  | { kind: "recook"; cookedAt?: string }
  | { kind: "shortage"; shortages: RecipeShortage[] };

/**
 * 献立レシピ 1 件。折りたたみ・食材（量の編集・在庫の紐づけ）・手順・
 * 「作った」（在庫不足の確認つき）・削除を持つ（agent-menu.md §2.2）。
 */
export const MenuRecipeCard = ({
  recipe,
  items,
  itemsLoaded = true,
  defaultExpanded = false,
}: MenuRecipeCardProps) => {
  const { t, i18n } = useTranslation("menu");
  const { t: tCommon } = useTranslation("common");
  const { toast } = useToast();
  const qc = useQueryClient();
  const detailsId = useId();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [dialog, setDialog] = useState<PendingDialog | null>(null);
  const [isCooking, setIsCooking] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [savingIngredientId, setSavingIngredientId] = useState<string | null>(null);
  const [pickerIngredientId, setPickerIngredientId] = useState<string | null>(null);
  const [shoppingOpen, setShoppingOpen] = useState(false);

  const updateIngredient = useUpdateMenuIngredient();
  const deleteRecipe = useDeleteMenuRecipe();
  const cookRecipe = useCookMenuRecipe();
  const uploadImage = useUploadMenuRecipeImage();
  const deleteImage = useDeleteMenuRecipeImage();
  const addShoppingItems = useAddMenuShoppingItems();
  // 「作った」の取り消し（#1342）: 成功 toast の「元に戻す」で在庫と作った記録を戻す
  const cookUndo = useUndoableAction<CookUndoPayload>({
    durationMs: COOK_UNDO_DURATION_MS,
    message: () => t("cookSuccess"),
    undoLabel: tCommon("undo"),
    onUndo: async (_id, payload) => {
      try {
        await undoCookMenuRecipe({
          recipeId: recipe.id,
          consumeUndos: payload.consumeUndos,
          previousCookedAt: payload.previousCookedAt,
          // 途中で失敗したら、再試行（toast の「元に戻す」を押し直す）では残りだけを戻す。
          // payload は useUndoableAction が保持している同じオブジェクトなので、ここで書き換える
          onConsumeUndone: (undone) => {
            payload.consumeUndos = payload.consumeUndos.filter((undo) => undo !== undone);
          },
        });
        toast(tCommon("undoSuccess"), "success");
      } catch (error) {
        toast(
          error instanceof OfflineError
            ? tCommon("offlineError")
            : error instanceof ConcurrentUpdateError
              ? t("cookUndoConflict")
              : tCommon("unknownError"),
          "error",
        );
        throw error;
      } finally {
        // 途中まで戻した場合もあるため、成否にかかわらず取り直す
        await invalidateAfterMenuCook(qc, payload.consumedItemIds);
      }
    },
  });
  // 「作った」記録のあるレシピは在庫をもう減らしてあり、買い足しの候補を出さない（1 日分のまとめ追加と揃える。#1359）
  const isCooked = recipe.cooked_at !== null;
  // 展開中だけ買い物リスト（未購入）を読む（追加済みの判定用。#1336）
  const { data: plannedShoppingItems, isSuccess: isShoppingLoaded } = useShoppingList("planned", {
    enabled: expanded && !isCooked,
  });
  // サムネイルと展開時のプレビューで同じ URL を使う
  const { data: imageUrl, isError: isImageUrlError } = useSignedMenuRecipeImage(recipe.image_path);
  const isImageBusy = uploadImage.isPending || deleteImage.isPending;

  const itemsById: Record<string, Item | undefined> = Object.fromEntries(
    items.map((item) => [item.id, item]),
  );
  // 同じ在庫を複数の食材で使う場合、行の在庫表示も合計で判定する（#1341）
  const requiredByItemId = sumConsumeAmountByItemId(recipe.ingredients);
  // 足りる / 不足は「作った」（checkRecipeStock）と同じく FEFO ロット 1 件の残量で判定する（#1346）。
  const stockCheckItemIds = [...requiredByItemId.keys()].sort();
  const fefoLotQuery = useQuery({
    queryKey: menuFefoLotsQueryKey(stockCheckItemIds),
    queryFn: () => fetchFefoLotByItemId(stockCheckItemIds),
    enabled: expanded && stockCheckItemIds.length > 0,
    staleTime: 30_000,
  });
  const fefoLotByItemId = fefoLotQuery.data ?? {};
  // 取得前に集計在庫で判定すると、取得後に「足りる」→「不足」と食い違うため確定させない（#1353）。
  // 取得に失敗したときは集計在庫で判定する（ロットが無い在庫と同じ扱い）
  const isStockChecking = stockCheckItemIds.length > 0 && fefoLotQuery.isPending;
  const shoppingCandidates =
    expanded && itemsLoaded && !isStockChecking && !isCooked
      ? buildMenuShoppingCandidates(recipe, itemsById, plannedShoppingItems ?? [], fefoLotByItemId)
      : [];
  // 候補が無くなったらシートを閉じる。開いたままだと空の一覧と押せない追加ボタンだけが残るため。
  // 1 日分のまとめ追加（DailyMenuShopping）と揃える（#1360, #1371）
  const isShoppingReady = expanded && itemsLoaded && !isStockChecking;
  if (shoppingOpen && isShoppingReady && shoppingCandidates.length === 0) {
    setShoppingOpen(false);
  }
  const availableAmountOf = (itemId: string | null): number | undefined => {
    const item = itemId ? itemsById[itemId] : undefined;
    return item ? getConsumableAmount(item, fefoLotByItemId[item.id]) : undefined;
  };
  const pickerIngredient =
    recipe.ingredients.find((ingredient) => ingredient.id === pickerIngredientId) ?? null;
  const cookedAtLabel = recipe.cooked_at
    ? formatMenuDateTime(recipe.cooked_at, i18n.language)
    : null;

  const saveIngredient = async (
    id: string,
    patch: Omit<UpdateMenuIngredientInput, "id">,
  ): Promise<boolean> => {
    setSavingIngredientId(id);
    try {
      await updateIngredient.mutateAsync({ id, ...patch });
      return true;
    } catch {
      // エラー toast は useUpdateMenuIngredient.onError が出す
      return false;
    } finally {
      setSavingIngredientId(null);
    }
  };

  const handleSaveQuantity = (
    ingredient: MenuIngredient,
    values: { quantity: number | null; unit: string | null },
  ) => {
    const item = ingredient.item_id ? itemsById[ingredient.item_id] : undefined;
    // 減らす量が「量」と同じだった（単位が在庫アイテムと同じ）なら、量の変更に合わせて減らす量も変える
    const syncConsume =
      item !== undefined &&
      values.quantity !== null &&
      ingredient.consume_amount !== null &&
      ingredient.consume_amount === ingredient.quantity &&
      values.unit === item.content_unit;
    void saveIngredient(
      ingredient.id,
      syncConsume ? { ...values, consume_amount: values.quantity } : values,
    );
  };

  const handleLink = async (values: MenuItemLinkValues) => {
    if (!pickerIngredient) return;
    if (await saveIngredient(pickerIngredient.id, values)) setPickerIngredientId(null);
  };

  const handleUnlink = async () => {
    if (!pickerIngredient) return;
    const ok = await saveIngredient(pickerIngredient.id, { item_id: null, consume_amount: null });
    if (ok) setPickerIngredientId(null);
  };

  const handleAddToShopping = async (selected: MenuShoppingCandidate[]) => {
    const targets = selected.map(({ name, linkedItemId, desiredUnits }) => ({
      name,
      linkedItemId,
      desiredUnits,
    }));
    try {
      const result = await addShoppingItems.mutateAsync({
        items: targets,
        note: t("shoppingNote", { name: recipe.name }),
      });
      // 失敗分があれば開いたままにする。成功分は買い物リストの再取得で「追加済み」になり、
      // 失敗分だけが選択されたまま残るので、そのまま押し直せる
      if (result.failed === 0) setShoppingOpen(false);
      if (result.added > 0) toast(t("shoppingAddSuccess", { count: result.added }), "success");
      if (result.failed > 0) toast(t("shoppingAddFailed", { count: result.failed }), "warning");
    } catch {
      // エラー toast は useAddMenuShoppingItems.onError が出す
    }
  };

  const runCook = async (force: boolean) => {
    setIsCooking(true);
    try {
      const result = await cookRecipe.mutateAsync({ recipe, itemsById, force });
      if (result.status === "blocked") {
        setDialog({ kind: "shortage", shortages: result.shortages });
        return;
      }
      setDialog(null);
      // 在庫が足りずに減らさなかった分も、減らせなかった食材として伝える。伝えないと成功に見える。
      // 削除済みの在庫は、下で別の理由として伝える
      const notDeducted = new Set([
        ...result.failedItemIds,
        ...result.skippedItemIds.filter((itemId) => itemsById[itemId]),
      ]).size;
      if (notDeducted > 0) {
        toast(t("cookPartial", { count: notDeducted }), "warning");
      } else if (
        result.missingItemIngredientIds.length > 0 ||
        result.unconsumedIngredientIds.length > 0
      ) {
        // 削除済み在庫・減らす量未設定はそれぞれ独立した「減らしていない」理由なので両方伝える
        if (result.missingItemIngredientIds.length > 0) {
          toast(
            t("cookSuccessMissingItem", { count: result.missingItemIngredientIds.length }),
            "warning",
          );
        }
        if (result.unconsumedIngredientIds.length > 0) {
          toast(
            t("cookSuccessNotDeducted", { count: result.unconsumedIngredientIds.length }),
            "warning",
          );
        }
      } else {
        cookUndo.start(crypto.randomUUID(), {
          consumeUndos: result.consumeUndos,
          consumedItemIds: result.consumedItemIds,
          previousCookedAt: recipe.cooked_at,
        });
      }
    } catch (error) {
      // ほかの端末で先に「作った」が押されていた。在庫はまだ減らしていない（#1463）
      if (error instanceof MenuCookConflictError) {
        toast(t("cookConflict"), "warning");
        setDialog(error.cookedAt ? { kind: "recook", cookedAt: error.cookedAt } : null);
        return;
      }
      // ほかのエラー toast は useCookMenuRecipe.onError が出す
      setDialog(null);
    } finally {
      setIsCooking(false);
    }
  };

  const handleCookClick = () => {
    if (recipe.cooked_at) {
      setDialog({ kind: "recook" });
      return;
    }
    void runCook(false);
  };

  const handleDelete = async () => {
    setIsDeleting(true);
    try {
      await deleteRecipe.mutateAsync(recipe.id);
      setDialog(null);
      toast(t("deleteSuccess"), "success");
    } catch {
      // エラー toast は useDeleteMenuRecipe.onError が出す
      setDialog(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleImageFile = async (file: File) => {
    if (isImageBusy) return;
    try {
      await uploadImage.mutateAsync({
        recipeId: recipe.id,
        file,
        oldImagePath: recipe.image_path,
      });
      toast(t("imageUploadSuccess"), "success");
    } catch {
      // エラー toast は useUploadMenuRecipeImage.onError が出す
    }
  };

  const handleDeleteImage = async () => {
    if (!recipe.image_path) {
      setDialog(null);
      return;
    }
    try {
      await deleteImage.mutateAsync({ recipeId: recipe.id, imagePath: recipe.image_path });
      toast(t("imageDeleteSuccess"), "success");
    } catch {
      // エラー toast は useDeleteMenuRecipeImage.onError が出す
    } finally {
      setDialog(null);
    }
  };

  const shortageList = (shortages: RecipeShortage[]) =>
    new Intl.ListFormat(i18n.language, { style: "narrow", type: "unit" }).format(
      shortages.map((s) =>
        t("shortageEntry", {
          name: s.item_name,
          required: formatMenuAmount(s.required),
          available: formatMenuAmount(s.available),
          unit: s.unit,
        }),
      ),
    );

  const dialogProps = (() => {
    if (!dialog) return null;
    switch (dialog.kind) {
      case "delete":
        return {
          title: t("deleteTitle"),
          message: t("deleteMessage", { name: recipe.name }),
          confirmLabel: t("delete"),
          variant: "destructive" as const,
          isConfirming: isDeleting,
          onConfirm: () => void handleDelete(),
        };
      case "deleteImage":
        return {
          title: t("imageDeleteTitle"),
          message: t("imageDeleteMessage", { name: recipe.name }),
          confirmLabel: t("delete"),
          variant: "destructive" as const,
          isConfirming: deleteImage.isPending,
          onConfirm: () => void handleDeleteImage(),
        };
      case "recook":
        return {
          title: t("cookAgainTitle"),
          message: t("cookAgainMessage", {
            date: dialog.cookedAt
              ? formatMenuDateTime(dialog.cookedAt, i18n.language)
              : (cookedAtLabel ?? ""),
          }),
          confirmLabel: t("cookAgainConfirm"),
          variant: "default" as const,
          isConfirming: isCooking,
          onConfirm: () => void runCook(false),
        };
      case "shortage":
        return {
          title: t("shortageTitle"),
          message: t("shortageMessage", { list: shortageList(dialog.shortages) }),
          confirmLabel: t("shortageConfirm"),
          variant: "default" as const,
          isConfirming: isCooking,
          onConfirm: () => void runCook(true),
        };
    }
  })();

  return (
    <article className="rounded-lg border bg-card">
      <button
        type="button"
        className="flex min-h-11 w-full items-center gap-3 px-4 py-2 text-left"
        aria-expanded={expanded}
        aria-controls={detailsId}
        onClick={() => setExpanded((v) => !v)}
      >
        <MenuRecipeImage
          src={recipe.image_path ? imageUrl : null}
          className="h-12 w-12 shrink-0 rounded-md"
        />
        <span className="min-w-0 flex-1 truncate font-medium">{recipe.name}</span>
        {recipe.cooked_at ? (
          <Badge variant="secondary" className="shrink-0">
            {t("cooked")}
          </Badge>
        ) : null}
        {recipe.source ? (
          <Badge variant="outline" className="max-w-24 shrink-0 truncate">
            {recipe.source}
          </Badge>
        ) : null}
        <ChevronDown
          className={cn("h-4 w-4 shrink-0 transition-transform", expanded && "rotate-180")}
          aria-hidden="true"
        />
        <span className="sr-only">
          {t(expanded ? "collapse" : "expand", { name: recipe.name })}
        </span>
      </button>

      {expanded ? (
        <div id={detailsId} className="space-y-4 border-t px-4 py-4">
          <div className="space-y-1 text-sm">
            {recipe.description ? <p>{recipe.description}</p> : null}
            <p className="text-xs text-muted-foreground">
              {[
                recipe.servings !== null ? t("servings", { count: recipe.servings }) : null,
                cookedAtLabel ? t("cookedAt", { date: cookedAtLabel }) : null,
                recipe.source ? t("source", { source: recipe.source }) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>

          <div>
            <h3 className="mb-1 text-sm font-semibold">{t("ingredients")}</h3>
            {recipe.ingredients.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("noIngredients")}</p>
            ) : (
              <ul className="divide-y">
                {recipe.ingredients.map((ingredient) => (
                  <MenuIngredientRow
                    key={ingredient.id}
                    ingredient={ingredient}
                    linkedItem={ingredient.item_id ? itemsById[ingredient.item_id] : undefined}
                    isLinkedItemMissing={
                      itemsLoaded &&
                      ingredient.item_id !== null &&
                      itemsById[ingredient.item_id] === undefined
                    }
                    requiredAmount={
                      ingredient.item_id ? requiredByItemId.get(ingredient.item_id) : undefined
                    }
                    availableAmount={availableAmountOf(ingredient.item_id)}
                    isStockChecking={isStockChecking}
                    isSaving={savingIngredientId === ingredient.id}
                    onSaveQuantity={(values) => handleSaveQuantity(ingredient, values)}
                    onOpenLinkPicker={() => setPickerIngredientId(ingredient.id)}
                  />
                ))}
              </ul>
            )}
            {shoppingCandidates.length > 0 ? (
              <Button
                variant="outline"
                size="sm"
                className="mt-2 min-h-11"
                onClick={() => setShoppingOpen(true)}
                disabled={!isShoppingLoaded}
              >
                <ShoppingCart className="mr-2 h-4 w-4" aria-hidden="true" />
                {t("addToShopping")}
              </Button>
            ) : null}
          </div>

          {recipe.steps.length > 0 ? (
            <div>
              <h3 className="mb-1 text-sm font-semibold">{t("steps")}</h3>
              <ol className="list-decimal space-y-1 pl-5 text-sm">
                {recipe.steps.map((step, index) => (
                  <li key={index}>{step}</li>
                ))}
              </ol>
            </div>
          ) : null}

          <div>
            <h3 className="mb-1 text-sm font-semibold">{t("image")}</h3>
            <ImageUploader
              previewUrl={recipe.image_path ? (imageUrl ?? null) : null}
              isUploading={uploadImage.isPending}
              onFile={(file) => void handleImageFile(file)}
              onDelete={recipe.image_path ? () => setDialog({ kind: "deleteImage" }) : undefined}
              deleteLabel={t("imageDelete")}
            />
            {/* 署名 URL を取れない（オブジェクトが無い等）とプレビューが出ず削除ボタンも出ないため、別に置く */}
            {recipe.image_path && isImageUrlError ? (
              <div className="mt-2 flex items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">{t("imageLoadError")}</p>
                <Button
                  variant="ghost"
                  size="sm"
                  className="min-h-11 text-destructive hover:text-destructive"
                  onClick={() => setDialog({ kind: "deleteImage" })}
                  disabled={isImageBusy}
                >
                  {t("imageDelete")}
                </Button>
              </div>
            ) : null}
          </div>

          <div className="flex items-center justify-between gap-2">
            <Button
              className="min-h-11"
              onClick={handleCookClick}
              disabled={isCooking || !itemsLoaded}
            >
              {isCooking ? (
                <Spinner className="mr-2 h-4 w-4" />
              ) : (
                <ChefHat className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              {t("cook")}
            </Button>
            <Button
              variant="ghost"
              className="min-h-11 text-destructive hover:text-destructive"
              onClick={() => setDialog({ kind: "delete" })}
              disabled={isDeleting}
            >
              <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />
              {t("delete")}
            </Button>
          </div>
        </div>
      ) : null}

      {pickerIngredient ? (
        <MenuItemLinkPicker
          open
          ingredient={pickerIngredient}
          items={items}
          isSaving={savingIngredientId === pickerIngredient.id}
          onLink={(values) => void handleLink(values)}
          onUnlink={() => void handleUnlink()}
          onClose={() => setPickerIngredientId(null)}
        />
      ) : null}

      <MenuShoppingSheet
        open={shoppingOpen}
        recipeName={recipe.name}
        candidates={shoppingCandidates}
        isSaving={addShoppingItems.isPending}
        onSubmit={(items) => void handleAddToShopping(items)}
        onClose={() => setShoppingOpen(false)}
      />

      <ConfirmDialog
        open={dialogProps !== null}
        title={dialogProps?.title ?? ""}
        message={dialogProps?.message ?? ""}
        confirmLabel={dialogProps?.confirmLabel}
        variant={dialogProps?.variant}
        isConfirming={dialogProps?.isConfirming}
        onConfirm={() => dialogProps?.onConfirm()}
        onCancel={() => setDialog(null)}
      />
    </article>
  );
};
