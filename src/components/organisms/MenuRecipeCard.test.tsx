import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import * as useMenuRecipeImageModule from "@/hooks/useMenuRecipeImage";
import type { CookMenuRecipeResult } from "@/hooks/useMenus";
import * as useMenusModule from "@/hooks/useMenus";
import * as useRecipesModule from "@/hooks/useRecipes";
import * as useShoppingListModule from "@/hooks/useShoppingList";
import { formatMenuDateTime } from "@/lib/menuFormat";
import { ConcurrentUpdateError } from "@/lib/requireOnline";
import { ToastContext, type ToastContextValue } from "@/lib/toast-context";
import type { RecipeFefoLot } from "@/types/recipe";
import type { ShoppingItem } from "@/types/shopping";

import i18n from "../../lib/i18n";
import { expectNoA11yViolations } from "../../test/a11y";
import {
  ingredientWithItem,
  ingredientWithoutItem,
  menuFixtureItems,
  oyakodonRecipe,
  salmonItem,
  salmonRecipe,
} from "./menu.fixtures";
import { MenuRecipeCard } from "./MenuRecipeCard";

const executed: CookMenuRecipeResult = {
  status: "executed",
  consumedItemIds: ["item-salmon"],
  skippedItemIds: [],
  failedItemIds: [],
  shortages: [],
  logInsertFailed: false,
  consumeUndos: [],
  unconsumedIngredientIds: [],
  missingItemIngredientIds: [],
};

const blocked: CookMenuRecipeResult = {
  status: "blocked",
  consumedItemIds: [],
  skippedItemIds: [],
  failedItemIds: [],
  shortages: [{ item_id: "item-salmon", item_name: "鮭", required: 2, available: 1, unit: "切れ" }],
  logInsertFailed: false,
  consumeUndos: [],
  unconsumedIngredientIds: [],
  missingItemIngredientIds: [],
};

let toastMock: ReturnType<typeof mock>;
let signedUrlFails = false;
let plannedShoppingItems: ShoppingItem[] = [];
let fefoLots: Record<string, RecipeFefoLot | undefined> = {};

const Wrapper = ({ children }: { children: ReactNode }) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const toastValue: ToastContextValue = {
    toasts: [],
    toast: toastMock as unknown as ToastContextValue["toast"],
    dismiss: () => {},
  };
  return (
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <ToastContext.Provider value={toastValue}>{children}</ToastContext.Provider>
      </I18nextProvider>
    </QueryClientProvider>
  );
};

describe("MenuRecipeCard", () => {
  let cookMutateAsync: ReturnType<typeof mock>;
  let deleteMutateAsync: ReturnType<typeof mock>;
  let updateMutateAsync: ReturnType<typeof mock>;
  let uploadImageMutateAsync: ReturnType<typeof mock>;
  let deleteImageMutateAsync: ReturnType<typeof mock>;
  let addShoppingMutateAsync: ReturnType<typeof mock>;
  let undoCookMock: ReturnType<typeof mock>;
  let fefoLotSpy: ReturnType<typeof spyOn<typeof useRecipesModule, "fetchFefoLotByItemId">>;
  let spies: ReturnType<typeof spyOn>[];

  beforeEach(() => {
    toastMock = mock(() => "toast-id");
    signedUrlFails = false;
    cookMutateAsync = mock(async () => executed);
    deleteMutateAsync = mock(async () => {});
    updateMutateAsync = mock(async () => {});
    uploadImageMutateAsync = mock(async () => "hh-1/recipe-salmon.webp");
    deleteImageMutateAsync = mock(async () => {});
    addShoppingMutateAsync = mock(async () => ({ added: 1, failed: 0 }));
    plannedShoppingItems = [];
    fefoLots = {};
    undoCookMock = mock(async () => {});
    fefoLotSpy = spyOn(useRecipesModule, "fetchFefoLotByItemId").mockImplementation(
      async () => fefoLots,
    );
    spies = [
      spyOn(useMenuRecipeImageModule, "useUploadMenuRecipeImage").mockReturnValue({
        mutateAsync: uploadImageMutateAsync,
        isPending: false,
      } as unknown as ReturnType<typeof useMenuRecipeImageModule.useUploadMenuRecipeImage>),
      spyOn(useMenuRecipeImageModule, "useDeleteMenuRecipeImage").mockReturnValue({
        mutateAsync: deleteImageMutateAsync,
        isPending: false,
      } as unknown as ReturnType<typeof useMenuRecipeImageModule.useDeleteMenuRecipeImage>),
      spyOn(useMenuRecipeImageModule, "useSignedMenuRecipeImage").mockImplementation(
        (path) =>
          (signedUrlFails
            ? { data: undefined, isError: !!path }
            : {
                data: path ? `https://signed.example/${path}` : undefined,
                isError: false,
              }) as unknown as ReturnType<typeof useMenuRecipeImageModule.useSignedMenuRecipeImage>,
      ),
      spyOn(useMenusModule, "useCookMenuRecipe").mockReturnValue({
        mutateAsync: cookMutateAsync,
      } as unknown as ReturnType<typeof useMenusModule.useCookMenuRecipe>),
      spyOn(useMenusModule, "useDeleteMenuRecipe").mockReturnValue({
        mutateAsync: deleteMutateAsync,
      } as unknown as ReturnType<typeof useMenusModule.useDeleteMenuRecipe>),
      spyOn(useMenusModule, "useUpdateMenuIngredient").mockReturnValue({
        mutateAsync: updateMutateAsync,
      } as unknown as ReturnType<typeof useMenusModule.useUpdateMenuIngredient>),
      spyOn(useMenusModule, "undoCookMenuRecipe").mockImplementation(
        undoCookMock as unknown as typeof useMenusModule.undoCookMenuRecipe,
      ),
      spyOn(useMenusModule, "useAddMenuShoppingItems").mockReturnValue({
        mutateAsync: addShoppingMutateAsync,
        isPending: false,
      } as unknown as ReturnType<typeof useMenusModule.useAddMenuShoppingItems>),
      fefoLotSpy,
      spyOn(useShoppingListModule, "useShoppingList").mockImplementation(
        () =>
          ({
            data: plannedShoppingItems,
            isSuccess: true,
          }) as unknown as ReturnType<typeof useShoppingListModule.useShoppingList>,
      ),
    ];
  });

  afterEach(() => {
    spies.forEach((spy) => spy.mockRestore());
  });

  it("折りたたみ時は料理名と登録元だけ。押すと展開して食材・手順を出す", async () => {
    const { getByRole, queryByText, getByText, container } = render(
      <MenuRecipeCard recipe={salmonRecipe} items={menuFixtureItems} />,
      { wrapper: Wrapper },
    );
    expect(getByText("鮭の塩焼き")).toBeDefined();
    expect(getByText("dots")).toBeDefined();
    expect(queryByText("グリルで 8 分焼く")).toBeNull();

    const toggle = getByRole("button", {
      name: (name) =>
        name.startsWith("鮭の塩焼き") &&
        name.includes(i18n.t("menu:expand", { name: "鮭の塩焼き" })),
    });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(getByText("グリルで 8 分焼く")).toBeDefined();
    expect(getByText(i18n.t("menu:linkedItem", { name: "鮭" }))).toBeDefined();
    expect(getByText(i18n.t("menu:servings", { count: 2 }), { exact: false })).toBeDefined();
    await expectNoA11yViolations(container);
  });

  it("「作った」で在庫を減らし、成功 toast を出す", async () => {
    const recipe = { ...salmonRecipe, ingredients: [ingredientWithItem] };
    const { getByRole } = render(
      <MenuRecipeCard recipe={recipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    fireEvent.click(getByRole("button", { name: i18n.t("menu:cook") }));
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(
        i18n.t("menu:cookSuccess"),
        "success",
        expect.objectContaining({
          action: expect.objectContaining({ label: i18n.t("common:undo") }),
        }),
      ),
    );
    expect(toastMock).toHaveBeenCalledTimes(1);
    const [args] = cookMutateAsync.mock.calls[0] as [Record<string, unknown>];
    expect(args.recipe).toBe(recipe);
    expect(args.force).toBe(false);
    expect((args.itemsById as Record<string, unknown>)["item-salmon"]).toBeDefined();
  });

  const clickUndoInToast = async () => {
    const call = toastMock.mock.calls.find(
      (args: unknown[]) => args[0] === i18n.t("menu:cookSuccess"),
    ) as [string, string, { action: { onClick: () => void } }] | undefined;
    expect(call).toBeDefined();
    call![2].action.onClick();
  };

  const consumeUndo = {
    kind: "lot" as const,
    itemId: "item-salmon",
    lotId: "lot-1",
    unitsBefore: 3,
    openedRemainingBefore: null,
    openedAtBefore: null,
    unitsAfter: 1,
    openedRemainingAfter: null,
    logId: "log-1",
  };

  it("成功 toast の「元に戻す」で在庫と作った記録を戻す (#1342)", async () => {
    cookMutateAsync.mockImplementation(async () => ({ ...executed, consumeUndos: [consumeUndo] }));
    const recipe = {
      ...salmonRecipe,
      cooked_at: "2026-12-07T10:00:00Z",
      ingredients: [ingredientWithItem],
    };
    const { getByRole } = render(
      <MenuRecipeCard recipe={recipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    // 作った済みなので確認ダイアログを経る
    fireEvent.click(getByRole("button", { name: i18n.t("menu:cook") }));
    fireEvent.click(getByRole("button", { name: i18n.t("menu:cookAgainConfirm") }));
    await waitFor(() => expect(cookMutateAsync).toHaveBeenCalled());
    await waitFor(clickUndoInToast);
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(i18n.t("common:undoSuccess"), "success"),
    );
    expect(undoCookMock).toHaveBeenCalledWith(
      expect.objectContaining({
        recipeId: recipe.id,
        consumeUndos: [consumeUndo],
        previousCookedAt: "2026-12-07T10:00:00Z",
      }),
    );
  });

  it("取り消しで在庫が変わっていたら（競合）その旨を toast で伝える (#1342)", async () => {
    undoCookMock.mockImplementation(async () => {
      throw new ConcurrentUpdateError();
    });
    const recipe = { ...salmonRecipe, ingredients: [ingredientWithItem] };
    const { getByRole } = render(
      <MenuRecipeCard recipe={recipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    fireEvent.click(getByRole("button", { name: i18n.t("menu:cook") }));
    await waitFor(clickUndoInToast);
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(i18n.t("menu:cookUndoConflict"), "error"),
    );
  });

  it("取り消しが途中で失敗したら、再試行では戻し済みの分を飛ばす (#1342)", async () => {
    const second = { ...consumeUndo, lotId: "lot-2", unitsAfter: 0, unitsBefore: 1 };
    cookMutateAsync.mockImplementation(async () => ({
      ...executed,
      consumeUndos: [consumeUndo, second],
    }));
    let attempt = 0;
    undoCookMock.mockImplementation(
      async (params: {
        consumeUndos: (typeof consumeUndo)[];
        onConsumeUndone?: (undo: typeof consumeUndo) => void;
      }) => {
        attempt++;
        if (attempt === 1) {
          // 在庫は 1 件（後に減らした second）だけ戻して、cooked_at の更新で失敗した想定
          params.onConsumeUndone?.(params.consumeUndos[1]!);
          throw new Error("network");
        }
      },
    );
    const recipe = { ...salmonRecipe, ingredients: [ingredientWithItem] };
    const { getByRole } = render(
      <MenuRecipeCard recipe={recipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    fireEvent.click(getByRole("button", { name: i18n.t("menu:cook") }));
    await waitFor(clickUndoInToast);
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(i18n.t("common:unknownError"), "error"),
    );
    // 再試行
    await clickUndoInToast();
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(i18n.t("common:undoSuccess"), "success"),
    );
    const retryParams = undoCookMock.mock.calls[1]![0] as { consumeUndos: unknown[] };
    expect(retryParams.consumeUndos).toEqual([consumeUndo]);
  });

  it("減らす量が未設定で減らさなかった食材があれば、件数を toast で伝える", async () => {
    cookMutateAsync.mockImplementationOnce(async () => ({
      ...executed,
      unconsumedIngredientIds: ["ing-salmon"],
    }));
    const { getByRole } = render(
      <MenuRecipeCard recipe={salmonRecipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    fireEvent.click(getByRole("button", { name: i18n.t("menu:cook") }));
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(
        i18n.t("menu:cookSuccessNotDeducted", { count: 1 }),
        "warning",
      ),
    );
  });

  it("紐づけ先の在庫が削除済みで減らさなかった食材があれば、件数を toast で伝える (#1334)", async () => {
    cookMutateAsync.mockImplementationOnce(async () => ({
      ...executed,
      missingItemIngredientIds: ["ing-salmon"],
    }));
    const { getByRole } = render(
      <MenuRecipeCard recipe={salmonRecipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    fireEvent.click(getByRole("button", { name: i18n.t("menu:cook") }));
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(
        i18n.t("menu:cookSuccessMissingItem", { count: 1 }),
        "warning",
      ),
    );
  });

  it("削除済み在庫と減らす量未設定の食材が両方あれば、両方の警告 toast を出す (#1334)", async () => {
    cookMutateAsync.mockImplementationOnce(async () => ({
      ...executed,
      missingItemIngredientIds: ["ing-salmon"],
      unconsumedIngredientIds: ["ing-other"],
    }));
    const { getByRole } = render(
      <MenuRecipeCard recipe={salmonRecipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    fireEvent.click(getByRole("button", { name: i18n.t("menu:cook") }));
    await waitFor(() => {
      expect(toastMock).toHaveBeenCalledWith(
        i18n.t("menu:cookSuccessMissingItem", { count: 1 }),
        "warning",
      );
      expect(toastMock).toHaveBeenCalledWith(
        i18n.t("menu:cookSuccessNotDeducted", { count: 1 }),
        "warning",
      );
    });
    expect(toastMock).not.toHaveBeenCalledWith(i18n.t("menu:cookSuccess"), "success");
  });

  it("在庫一覧に無いアイテムに紐づいた食材は削除済みと表示する (#1334)", () => {
    const { getByText } = render(
      <MenuRecipeCard recipe={salmonRecipe} items={[]} defaultExpanded />,
      { wrapper: Wrapper },
    );
    expect(getByText(i18n.t("menu:linkedItemMissing"))).toBeDefined();
  });

  it("同じ在庫に紐づく複数の食材は、減らす量の合計で在庫の足りる/不足を表示する (#1341)", async () => {
    // 鮭は 3 切れ。2 切れ + 2 切れ = 4 切れで足りない
    const recipe = {
      ...salmonRecipe,
      ingredients: [
        ingredientWithItem,
        { ...ingredientWithItem, id: "ing-salmon-2", position: 1, name: "鮭（フレーク用）" },
      ],
    };
    const { findAllByText, queryByText } = render(
      <MenuRecipeCard recipe={recipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    expect(await findAllByText(i18n.t("menu:stockShort"))).toHaveLength(2);
    expect(queryByText(i18n.t("menu:stockEnough"))).toBeNull();
  });

  it("在庫の足りる/不足と買い物候補は「作った」と同じく FEFO ロット 1 件の残量で判定する (#1346)", async () => {
    // 鮭は合計 3 切れあるが、FEFO ロット（期限が最も近いロット）には 1 切れしかない。2 切れ必要
    fefoLots = { "item-salmon": { units: 1, opened_remaining: null } };
    const recipe = { ...salmonRecipe, ingredients: [ingredientWithItem] };
    const { findByText, findByRole, queryByText } = render(
      <MenuRecipeCard recipe={recipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    expect(await findByText(i18n.t("menu:stockShort"))).toBeDefined();
    expect(queryByText(i18n.t("menu:stockEnough"))).toBeNull();
    expect(await findByRole("button", { name: i18n.t("menu:addToShopping") })).toBeDefined();
  });

  it("FEFO ロットの取得中は在庫の足りる/不足を確定させず、買い物リスト追加も出さない (#1353)", async () => {
    // 集計在庫は 1 切れで不足だが、取得前に集計在庫で判定しない
    let resolveLots: (lots: Record<string, RecipeFefoLot | undefined>) => void = () => {};
    fefoLotSpy.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveLots = resolve;
        }),
    );
    const recipe = { ...salmonRecipe, ingredients: [ingredientWithItem] };
    const items = menuFixtureItems.map((item) => ({ ...item, units: 1 }));
    const { findByText, findByRole, queryByText, queryByRole } = render(
      <MenuRecipeCard recipe={recipe} items={items} defaultExpanded />,
      { wrapper: Wrapper },
    );
    expect(await findByText(i18n.t("menu:stockChecking"))).toBeDefined();
    expect(queryByText(i18n.t("menu:stockShort"))).toBeNull();
    expect(queryByRole("button", { name: i18n.t("menu:addToShopping") })).toBeNull();

    resolveLots({});
    expect(await findByText(i18n.t("menu:stockShort"))).toBeDefined();
    expect(queryByText(i18n.t("menu:stockChecking"))).toBeNull();
    expect(await findByRole("button", { name: i18n.t("menu:addToShopping") })).toBeDefined();
  });

  it("FEFO ロットの取得に失敗したら集計在庫で判定する (#1353)", async () => {
    fefoLotSpy.mockImplementation(async () => {
      throw new Error("network");
    });
    const recipe = { ...salmonRecipe, ingredients: [ingredientWithItem] };
    const items = menuFixtureItems.map((item) => ({ ...item, units: 1 }));
    const { findByText, findByRole } = render(
      <MenuRecipeCard recipe={recipe} items={items} defaultExpanded />,
      { wrapper: Wrapper },
    );
    expect(await findByText(i18n.t("menu:stockShort"))).toBeDefined();
    expect(await findByRole("button", { name: i18n.t("menu:addToShopping") })).toBeDefined();
  });

  it("ロットが無い在庫は従来どおり集計在庫で判定する (#1346)", async () => {
    const recipe = { ...salmonRecipe, ingredients: [ingredientWithItem] };
    const { findByText } = render(
      <MenuRecipeCard recipe={recipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    expect(await findByText(i18n.t("menu:stockEnough"))).toBeDefined();
  });

  it("在庫が足りる食材だけなら「不足分を買い物リストへ」を出さない (#1336)", async () => {
    const recipe = { ...salmonRecipe, ingredients: [ingredientWithItem] };
    const { findByText, queryByRole } = render(
      <MenuRecipeCard recipe={recipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    // FEFO ロットの取得後（判定が確定した後）も出さない（#1353）
    expect(await findByText(i18n.t("menu:stockEnough"))).toBeDefined();
    expect(queryByRole("button", { name: i18n.t("menu:addToShopping") })).toBeNull();
  });

  it("「作った」記録のあるレシピは不足があっても「不足分を買い物リストへ」を出さない (#1359)", async () => {
    // 鮭は 3 切れ、5 切れ必要で不足だが、作った後なので買い足しの候補にしない
    const recipe = {
      ...salmonRecipe,
      cooked_at: "2026-12-08T03:30:00Z",
      ingredients: [{ ...ingredientWithItem, consume_amount: 5 }, ingredientWithoutItem],
    };
    const { findByText, queryByRole } = render(
      <MenuRecipeCard recipe={recipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    expect(await findByText(i18n.t("menu:stockShort"))).toBeDefined();
    expect(queryByRole("button", { name: i18n.t("menu:addToShopping") })).toBeNull();
  });

  it("不足の食材を選んで買い物リストへ追加し、件数を toast で伝える (#1336)", async () => {
    // 鮭は 3 切れ、5 切れ必要で不足。塩は未紐づけ（既定では選ばない）
    const recipe = {
      ...salmonRecipe,
      ingredients: [{ ...ingredientWithItem, consume_amount: 5 }, ingredientWithoutItem],
    };
    const { findByRole, getByRole, queryByRole } = render(
      <MenuRecipeCard recipe={recipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    fireEvent.click(await findByRole("button", { name: i18n.t("menu:addToShopping") }));
    const dialog = getByRole("dialog");
    expect((within(dialog).getByRole("checkbox", { name: /鮭/ }) as HTMLInputElement).checked).toBe(
      true,
    );
    expect((within(dialog).getByRole("checkbox", { name: /塩/ }) as HTMLInputElement).checked).toBe(
      false,
    );
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: i18n.t("menu:shoppingSheetSubmit", { count: 1 }),
      }),
    );
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(
        i18n.t("menu:shoppingAddSuccess", { count: 1 }),
        "success",
      ),
    );
    expect(addShoppingMutateAsync).toHaveBeenCalledWith({
      items: [{ name: "鮭", linkedItemId: "item-salmon", desiredUnits: 2 }],
      note: i18n.t("menu:shoppingNote", { name: recipe.name }),
    });
    // すべて追加できたらシートを閉じる
    await waitFor(() => expect(queryByRole("dialog")).toBeNull());
  });

  it("シートを開いたまま候補が 0 件になったら閉じ、候補が戻っても勝手に開かない (#1371)", async () => {
    // 鮭は 3 切れ、5 切れ必要で不足
    const recipe = { ...salmonRecipe, ingredients: [{ ...ingredientWithItem, consume_amount: 5 }] };
    const { findByRole, getByRole, queryByRole, rerender } = render(
      <MenuRecipeCard recipe={recipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    fireEvent.click(await findByRole("button", { name: i18n.t("menu:addToShopping") }));
    expect(getByRole("dialog")).toBeDefined();

    // 別の世帯メンバーが補充し、在庫が足りるようになる
    const restocked = menuFixtureItems.map((item) =>
      item.id === salmonItem.id ? { ...item, units: 10 } : item,
    );
    rerender(<MenuRecipeCard recipe={recipe} items={restocked} defaultExpanded />);
    expect(queryByRole("dialog")).toBeNull();
    expect(queryByRole("button", { name: i18n.t("menu:addToShopping") })).toBeNull();

    // また不足になっても、ボタンだけ出てシートは開かない
    rerender(<MenuRecipeCard recipe={recipe} items={menuFixtureItems} defaultExpanded />);
    expect(await findByRole("button", { name: i18n.t("menu:addToShopping") })).toBeDefined();
    expect(queryByRole("dialog")).toBeNull();
  });

  it("一部の追加に失敗したら警告 toast も出す (#1336)", async () => {
    addShoppingMutateAsync.mockImplementation(async () => ({ added: 1, failed: 1 }));
    const recipe = {
      ...salmonRecipe,
      ingredients: [{ ...ingredientWithItem, consume_amount: 5 }, ingredientWithoutItem],
    };
    const { findByRole, getByRole } = render(
      <MenuRecipeCard recipe={recipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    fireEvent.click(await findByRole("button", { name: i18n.t("menu:addToShopping") }));
    const dialog = getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /塩/ }));
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: i18n.t("menu:shoppingSheetSubmit", { count: 2 }),
      }),
    );
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(
        i18n.t("menu:shoppingAddFailed", { count: 1 }),
        "warning",
      ),
    );
    // 失敗分を押し直せるようにシートは開いたまま
    expect(getByRole("dialog")).toBeDefined();
  });

  it("すでに買い物リストにある食材は「追加済み」で選べない (#1336)", async () => {
    plannedShoppingItems = [
      {
        id: "shop-1",
        user_id: "user-1",
        name: "鮭",
        desired_units: 1,
        note: null,
        linked_item_id: "item-salmon",
        auto_added: false,
        status: "planned",
        purchased_at: null,
        created_item_id: null,
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
      },
    ];
    const recipe = { ...salmonRecipe, ingredients: [{ ...ingredientWithItem, consume_amount: 5 }] };
    const { findByRole, getByRole } = render(
      <MenuRecipeCard recipe={recipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    fireEvent.click(await findByRole("button", { name: i18n.t("menu:addToShopping") }));
    const dialog = getByRole("dialog");
    const checkbox = within(dialog).getByRole("checkbox", { name: /鮭/ }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    expect(checkbox.disabled).toBe(true);
    expect(within(dialog).getByText(i18n.t("menu:shoppingAlreadyPlanned"))).toBeDefined();
  });

  it("在庫一覧の取得前は削除済み表示をせず「作った」も押せない (#1334)", () => {
    const { getByRole, queryByText } = render(
      <MenuRecipeCard recipe={salmonRecipe} items={[]} itemsLoaded={false} defaultExpanded />,
      { wrapper: Wrapper },
    );
    expect(queryByText(i18n.t("menu:linkedItemMissing"))).toBeNull();
    expect(getByRole("button", { name: i18n.t("menu:cook") }).hasAttribute("disabled")).toBe(true);
  });

  it("ほかの端末で先に「作った」が押されていたら、その日時で確認を出す (#1463)", async () => {
    cookMutateAsync.mockImplementationOnce(async () => {
      throw new useMenusModule.MenuCookConflictError("2026-12-24T09:00:00Z");
    });
    const { getByRole, findByRole } = render(
      <MenuRecipeCard recipe={salmonRecipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    fireEvent.click(getByRole("button", { name: i18n.t("menu:cook") }));
    const dialog = await findByRole("alertdialog");
    expect(dialog.textContent).toContain(
      i18n.t("menu:cookAgainMessage", {
        date: formatMenuDateTime("2026-12-24T09:00:00Z", i18n.language),
      }),
    );
    expect(toastMock).toHaveBeenCalledWith(i18n.t("menu:cookConflict"), "warning");
    expect(cookMutateAsync).toHaveBeenCalledTimes(1);
  });

  it("記録が取り消されていた競合では、確認を出さず知らせるだけにする (#1463)", async () => {
    cookMutateAsync.mockImplementationOnce(async () => {
      throw new useMenusModule.MenuCookConflictError(null);
    });
    const { getByRole, queryByRole } = render(
      <MenuRecipeCard recipe={salmonRecipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    fireEvent.click(getByRole("button", { name: i18n.t("menu:cook") }));
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(i18n.t("menu:cookConflict"), "warning"),
    );
    expect(queryByRole("alertdialog")).toBeNull();
  });

  it("量が減らす量と同じで単位が在庫と同じなら、量の変更で減らす量も変える", async () => {
    const user = userEvent.setup();
    const { getByRole, getByLabelText } = render(
      <MenuRecipeCard recipe={salmonRecipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    await user.click(getByRole("button", { name: i18n.t("menu:editQuantity", { name: "鮭" }) }));
    await user.type(getByLabelText(i18n.t("menu:quantity")), "3");
    await user.click(getByRole("button", { name: i18n.t("common:save") }));
    await waitFor(() =>
      expect(updateMutateAsync).toHaveBeenCalledWith({
        id: "ing-salmon",
        quantity: 23,
        unit: "切れ",
        consume_amount: 23,
      }),
    );
  });

  it("単位が在庫と違う量の変更では減らす量を変えない", async () => {
    const user = userEvent.setup();
    const { getByRole, getByLabelText } = render(
      <MenuRecipeCard recipe={salmonRecipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    await user.click(getByRole("button", { name: i18n.t("menu:editQuantity", { name: "鮭" }) }));
    await user.type(getByLabelText(i18n.t("menu:unit")), "g");
    await user.click(getByRole("button", { name: i18n.t("common:save") }));
    await waitFor(() =>
      expect(updateMutateAsync).toHaveBeenCalledWith({
        id: "ing-salmon",
        quantity: 2,
        unit: "切れg",
      }),
    );
  });

  it("在庫不足なら確認ダイアログを出し、「足りる分だけ減らす」で force 実行", async () => {
    cookMutateAsync.mockImplementationOnce(async () => blocked);
    const { getByRole, findByRole } = render(
      <MenuRecipeCard recipe={salmonRecipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    fireEvent.click(getByRole("button", { name: i18n.t("menu:cook") }));
    const dialog = await findByRole("alertdialog");
    expect(dialog.textContent).toContain(i18n.t("menu:shortageTitle"));
    expect(dialog.textContent).toContain("鮭");
    fireEvent.click(getByRole("button", { name: i18n.t("menu:shortageConfirm") }));
    await waitFor(() => expect(cookMutateAsync).toHaveBeenCalledTimes(2));
    const [args] = cookMutateAsync.mock.calls[1] as [Record<string, unknown>];
    expect(args.force).toBe(true);
  });

  it("不足で減らさなかった食材があれば、成功ではなく警告を出す", async () => {
    cookMutateAsync.mockImplementationOnce(async () => ({
      ...executed,
      skippedItemIds: [menuFixtureItems[0].id, "deleted-item"],
    }));
    const { getByRole } = render(
      <MenuRecipeCard recipe={salmonRecipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    fireEvent.click(getByRole("button", { name: i18n.t("menu:cook") }));
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(i18n.t("menu:cookPartial", { count: 1 }), "warning"),
    );
    expect(toastMock).toHaveBeenCalledTimes(1);
  });

  it("作った済みのレシピは「もう一度減らしますか？」を確認してから実行する", async () => {
    const { getByRole, findByRole } = render(
      <MenuRecipeCard recipe={oyakodonRecipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    expect(
      getByRole("button", {
        name: (name) =>
          name.startsWith("親子丼") && name.includes(i18n.t("menu:collapse", { name: "親子丼" })),
      }),
    ).toBeDefined();
    fireEvent.click(getByRole("button", { name: i18n.t("menu:cook") }));
    const dialog = await findByRole("alertdialog");
    expect(dialog.textContent).toContain(i18n.t("menu:cookAgainTitle"));
    expect(cookMutateAsync).not.toHaveBeenCalled();
    fireEvent.click(getByRole("button", { name: i18n.t("menu:cookAgainConfirm") }));
    await waitFor(() => expect(cookMutateAsync).toHaveBeenCalledTimes(1));
  });

  it("削除は確認ダイアログ（在庫は戻らない旨）を経て実行する", async () => {
    const { getByRole, findByRole, getAllByRole } = render(
      <MenuRecipeCard recipe={salmonRecipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    fireEvent.click(getByRole("button", { name: i18n.t("menu:delete") }));
    const dialog = await findByRole("alertdialog");
    expect(dialog.textContent).toContain(i18n.t("menu:deleteMessage", { name: "鮭の塩焼き" }));
    const deleteButtons = getAllByRole("button", { name: i18n.t("menu:delete") });
    fireEvent.click(deleteButtons[deleteButtons.length - 1]);
    await waitFor(() => expect(deleteMutateAsync).toHaveBeenCalledWith("recipe-salmon"));
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(i18n.t("menu:deleteSuccess"), "success"),
    );
  });

  it("紐づけ解除で item_id と consume_amount を null にする", async () => {
    const { getByRole, findByRole } = render(
      <MenuRecipeCard recipe={salmonRecipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    fireEvent.click(
      getByRole("button", {
        name: (name) => name.includes(i18n.t("menu:changeLink", { name: "鮭" })),
      }),
    );
    await findByRole("dialog");
    fireEvent.click(getByRole("button", { name: i18n.t("menu:unlink") }));
    await waitFor(() =>
      expect(updateMutateAsync).toHaveBeenCalledWith({
        id: "ing-salmon",
        item_id: null,
        consume_amount: null,
      }),
    );
  });

  it("未紐づけの食材をピッカーから紐づける", async () => {
    const user = userEvent.setup();
    const recipe = {
      ...salmonRecipe,
      ingredients: [{ ...ingredientWithoutItem, name: "米", quantity: 1, unit: "合" }],
    };
    const { getByRole, findByRole, queryByRole, getByLabelText } = render(
      <MenuRecipeCard recipe={recipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    await user.click(getByRole("button", { name: i18n.t("menu:linkToStock") }));
    const dialog = await findByRole("dialog");
    // 検索語の初期値は食材名なので「米」が候補に出る
    await user.click(within(dialog).getByRole("button", { name: /米/ }));
    await user.type(getByLabelText(i18n.t("menu:consumeAmount", { unit: "g" })), "150");
    await user.click(getByRole("button", { name: i18n.t("menu:link") }));
    await waitFor(() =>
      expect(updateMutateAsync).toHaveBeenCalledWith({
        id: "ing-salt",
        item_id: "item-rice",
        consume_amount: 150,
      }),
    );
    await waitFor(() => expect(queryByRole("dialog")).toBeNull());
  });

  it("画像があれば料理名の左にサムネイルを出す", () => {
    const recipe = { ...salmonRecipe, image_path: "hh-1/recipe-salmon.webp" };
    const { getByRole } = render(<MenuRecipeCard recipe={recipe} items={menuFixtureItems} />, {
      wrapper: Wrapper,
    });
    const toggle = getByRole("button", {
      name: (name) =>
        name.startsWith("鮭の塩焼き") &&
        name.includes(i18n.t("menu:expand", { name: "鮭の塩焼き" })),
    });
    const img = toggle.querySelector("img");
    expect(img?.getAttribute("src")).toBe("https://signed.example/hh-1/recipe-salmon.webp");
    // サムネイルは料理名より前（左）に置く
    expect(toggle.firstElementChild).toBe(img);
  });

  it("画像がなければサムネイルの位置にアイコンを出す", () => {
    const { getByTestId } = render(
      <MenuRecipeCard recipe={salmonRecipe} items={menuFixtureItems} />,
      { wrapper: Wrapper },
    );
    expect(getByTestId("menu-recipe-image-fallback")).toBeDefined();
  });

  it("展開して写真を選ぶとアップロードし、成功 toast を出す", async () => {
    const { container } = render(
      <MenuRecipeCard recipe={salmonRecipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File(["x"], "dish.jpg", { type: "image/jpeg" });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() =>
      expect(uploadImageMutateAsync).toHaveBeenCalledWith({
        recipeId: "recipe-salmon",
        file,
        oldImagePath: null,
      }),
    );
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(i18n.t("menu:imageUploadSuccess"), "success"),
    );
  });

  it("写真の削除は確認ダイアログを経て実行する", async () => {
    const user = userEvent.setup();
    const recipe = { ...salmonRecipe, image_path: "hh-1/recipe-salmon.webp" };
    const { getByRole, findByRole } = render(
      <MenuRecipeCard recipe={recipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    await user.click(getByRole("button", { name: i18n.t("menu:imageDelete") }));
    const dialog = await findByRole("alertdialog");
    expect(within(dialog).getByText(i18n.t("menu:imageDeleteTitle"))).toBeDefined();
    expect(deleteImageMutateAsync).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: i18n.t("menu:delete") }));
    await waitFor(() =>
      expect(deleteImageMutateAsync).toHaveBeenCalledWith({
        recipeId: "recipe-salmon",
        imagePath: "hh-1/recipe-salmon.webp",
      }),
    );
  });

  it("写真の署名 URL を取れなくても削除できる", async () => {
    signedUrlFails = true;
    const user = userEvent.setup();
    const recipe = { ...salmonRecipe, image_path: "hh-1/recipe-salmon/missing.webp" };
    const { getByRole, getByText, findByRole } = render(
      <MenuRecipeCard recipe={recipe} items={menuFixtureItems} defaultExpanded />,
      { wrapper: Wrapper },
    );
    expect(getByText(i18n.t("menu:imageLoadError"))).toBeDefined();
    await user.click(getByRole("button", { name: i18n.t("menu:imageDelete") }));
    const dialog = await findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: i18n.t("menu:delete") }));
    await waitFor(() =>
      expect(deleteImageMutateAsync).toHaveBeenCalledWith({
        recipeId: "recipe-salmon",
        imagePath: "hh-1/recipe-salmon/missing.webp",
      }),
    );
  });
});
