import { fireEvent, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, mock } from "bun:test";
import { type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import {
  ingredientWithItem,
  ingredientWithoutItem,
  salmonItem,
} from "@/components/organisms/menu.fixtures";

import i18n from "../../lib/i18n";
import { expectNoA11yViolations } from "../../test/a11y";
import { MenuIngredientRow } from "./MenuIngredientRow";

const wrapper = ({ children }: { children: ReactNode }) => (
  <I18nextProvider i18n={i18n}>
    <ul>{children}</ul>
  </I18nextProvider>
);

describe("MenuIngredientRow", () => {
  it("紐づいた食材は名前・量・在庫アイテム名と「足りる」を出す", async () => {
    const { container, getByText } = render(
      <MenuIngredientRow
        ingredient={ingredientWithItem}
        linkedItem={salmonItem}
        onSaveQuantity={() => {}}
        onOpenLinkPicker={() => {}}
      />,
      { wrapper },
    );
    expect(getByText("2 切れ")).toBeDefined();
    expect(getByText(i18n.t("menu:linkedItem", { name: "鮭" }))).toBeDefined();
    expect(getByText(i18n.t("menu:stockEnough"))).toBeDefined();
    await expectNoA11yViolations(container);
  });

  it("FEFO ロットの取得中は「足りる / 不足」を確定させず「確認中」を出す (#1353)", async () => {
    // 集計在庫（3 切れ）では足りるが、取得中は判定を出さない
    const { container, getByText, queryByText } = render(
      <MenuIngredientRow
        ingredient={ingredientWithItem}
        linkedItem={salmonItem}
        isStockChecking
        onSaveQuantity={() => {}}
        onOpenLinkPicker={() => {}}
      />,
      { wrapper },
    );
    expect(getByText(i18n.t("menu:stockChecking"))).toBeDefined();
    expect(queryByText(i18n.t("menu:stockEnough"))).toBeNull();
    expect(queryByText(i18n.t("menu:stockShort"))).toBeNull();
    await expectNoA11yViolations(container);
  });

  it("減らす量が未設定なら、取得中でも「消費量未設定」を出す (#1353)", () => {
    const { getByText, queryByText } = render(
      <MenuIngredientRow
        ingredient={{ ...ingredientWithItem, consume_amount: null }}
        linkedItem={salmonItem}
        isStockChecking
        onSaveQuantity={() => {}}
        onOpenLinkPicker={() => {}}
      />,
      { wrapper },
    );
    expect(getByText(i18n.t("menu:stockUnknown"))).toBeDefined();
    expect(queryByText(i18n.t("menu:stockChecking"))).toBeNull();
  });

  it("紐づけ先の在庫が削除済みなら、その旨を出して紐づけし直せる (#1334)", async () => {
    const onOpenLinkPicker = mock(() => {});
    const { container, getByText, getByRole, queryByText } = render(
      <MenuIngredientRow
        ingredient={ingredientWithItem}
        isLinkedItemMissing
        onSaveQuantity={() => {}}
        onOpenLinkPicker={onOpenLinkPicker}
      />,
      { wrapper },
    );
    expect(getByText(i18n.t("menu:linkedItemMissing"))).toBeDefined();
    expect(queryByText(i18n.t("menu:linkedItem", { name: "—" }))).toBeNull();
    fireEvent.click(
      getByRole("button", {
        name: (name) =>
          name.startsWith(i18n.t("menu:linkedItemMissing")) &&
          name.includes(i18n.t("menu:changeLink", { name: "鮭" })),
      }),
    );
    expect(onOpenLinkPicker).toHaveBeenCalledTimes(1);
    await expectNoA11yViolations(container);
  });

  it("紐づいた食材は作ったときに在庫から減らす量を在庫アイテムの単位で出す", () => {
    const { getByText } = render(
      <MenuIngredientRow
        ingredient={{ ...ingredientWithItem, consume_amount: 1.5 }}
        linkedItem={salmonItem}
        onSaveQuantity={() => {}}
        onOpenLinkPicker={() => {}}
      />,
      { wrapper },
    );
    expect(getByText(i18n.t("menu:deductAmount", { amount: "1.5", unit: "切れ" }))).toBeDefined();
  });

  it("在庫が消費量より少なければ「不足」", () => {
    const { getByText } = render(
      <MenuIngredientRow
        ingredient={ingredientWithItem}
        linkedItem={{ ...salmonItem, units: 1 }}
        onSaveQuantity={() => {}}
        onOpenLinkPicker={() => {}}
      />,
      { wrapper },
    );
    expect(getByText(i18n.t("menu:stockShort"))).toBeDefined();
  });

  it("同じ在庫を使う他の食材と合わせて足りなければ「不足」 (#1341)", () => {
    const { getByText, queryByText } = render(
      <MenuIngredientRow
        ingredient={ingredientWithItem}
        linkedItem={salmonItem}
        requiredAmount={4}
        onSaveQuantity={() => {}}
        onOpenLinkPicker={() => {}}
      />,
      { wrapper },
    );
    // 鮭は 3 切れ。この食材だけなら 2 切れで足りるが、合計 4 切れは足りない
    expect(getByText(i18n.t("menu:stockShort"))).toBeDefined();
    expect(queryByText(i18n.t("menu:stockEnough"))).toBeNull();
  });

  it("合計が在庫以内なら「足りる」 (#1341)", () => {
    const { getByText } = render(
      <MenuIngredientRow
        ingredient={ingredientWithItem}
        linkedItem={salmonItem}
        requiredAmount={3}
        onSaveQuantity={() => {}}
        onOpenLinkPicker={() => {}}
      />,
      { wrapper },
    );
    expect(getByText(i18n.t("menu:stockEnough"))).toBeDefined();
  });

  it("「作った」で減らせる残量（availableAmount）が足りなければ集計在庫が足りても「不足」 (#1346)", () => {
    const { getByText, queryByText } = render(
      <MenuIngredientRow
        ingredient={ingredientWithItem}
        linkedItem={salmonItem}
        availableAmount={1}
        onSaveQuantity={() => {}}
        onOpenLinkPicker={() => {}}
      />,
      { wrapper },
    );
    // 鮭は合計 3 切れだが、FEFO ロットには 1 切れ。2 切れ必要
    expect(getByText(i18n.t("menu:stockShort"))).toBeDefined();
    expect(queryByText(i18n.t("menu:stockEnough"))).toBeNull();
  });

  it("消費量が未設定なら「消費量未設定」", () => {
    const { getByText } = render(
      <MenuIngredientRow
        ingredient={{ ...ingredientWithItem, consume_amount: null }}
        linkedItem={salmonItem}
        onSaveQuantity={() => {}}
        onOpenLinkPicker={() => {}}
      />,
      { wrapper },
    );
    expect(getByText(i18n.t("menu:stockUnknown"))).toBeDefined();
  });

  it("未紐づけの食材は「在庫に紐づけ」でピッカーを開く", () => {
    const onOpenLinkPicker = mock(() => {});
    const { getByRole } = render(
      <MenuIngredientRow
        ingredient={ingredientWithoutItem}
        onSaveQuantity={() => {}}
        onOpenLinkPicker={onOpenLinkPicker}
      />,
      { wrapper },
    );
    fireEvent.click(getByRole("button", { name: i18n.t("menu:linkToStock") }));
    expect(onOpenLinkPicker).toHaveBeenCalledTimes(1);
  });

  it("紐づき済みの食材は紐づけ表示からピッカーを開ける", () => {
    const onOpenLinkPicker = mock(() => {});
    const { getByRole } = render(
      <MenuIngredientRow
        ingredient={ingredientWithItem}
        linkedItem={salmonItem}
        onSaveQuantity={() => {}}
        onOpenLinkPicker={onOpenLinkPicker}
      />,
      { wrapper },
    );
    fireEvent.click(
      getByRole("button", {
        name: (name) =>
          name.startsWith(i18n.t("menu:linkedItem", { name: salmonItem.name })) &&
          name.includes(i18n.t("menu:changeLink", { name: "鮭" })),
      }),
    );
    expect(onOpenLinkPicker).toHaveBeenCalledTimes(1);
  });

  it("鉛筆 → 量と単位を変えて保存すると onSaveQuantity が呼ばれる", async () => {
    const user = userEvent.setup();
    const onSaveQuantity = mock(() => {});
    const { getByRole, getByLabelText } = render(
      <MenuIngredientRow
        ingredient={ingredientWithItem}
        linkedItem={salmonItem}
        onSaveQuantity={onSaveQuantity}
        onOpenLinkPicker={() => {}}
      />,
      { wrapper },
    );
    fireEvent.click(getByRole("button", { name: i18n.t("menu:editQuantity", { name: "鮭" }) }));
    await user.clear(getByLabelText(i18n.t("menu:quantity")));
    await user.type(getByLabelText(i18n.t("menu:quantity")), "3");
    await user.clear(getByLabelText(i18n.t("menu:unit")));
    await user.type(getByLabelText(i18n.t("menu:unit")), " 切 ");
    await user.click(getByRole("button", { name: i18n.t("common:save") }));
    expect(onSaveQuantity).toHaveBeenCalledWith({ quantity: 3, unit: "切" });
  });

  it("0 以下の量はエラーで保存しない", async () => {
    const user = userEvent.setup();
    const onSaveQuantity = mock(() => {});
    const { getByRole, getByLabelText } = render(
      <MenuIngredientRow
        ingredient={ingredientWithoutItem}
        onSaveQuantity={onSaveQuantity}
        onOpenLinkPicker={() => {}}
      />,
      { wrapper },
    );
    await user.click(getByRole("button", { name: i18n.t("menu:editQuantity", { name: "塩" }) }));
    await user.type(getByLabelText(i18n.t("menu:quantity")), "0");
    await user.click(getByRole("button", { name: i18n.t("common:save") }));
    expect(onSaveQuantity).not.toHaveBeenCalled();
    expect(getByRole("alert").textContent).toBe(i18n.t("menu:quantityInvalid"));
  });

  it("量・単位が空なら null で保存する", async () => {
    const user = userEvent.setup();
    const onSaveQuantity = mock(() => {});
    const { getByRole } = render(
      <MenuIngredientRow
        ingredient={{ ...ingredientWithoutItem, unit: null }}
        onSaveQuantity={onSaveQuantity}
        onOpenLinkPicker={() => {}}
      />,
      { wrapper },
    );
    await user.click(getByRole("button", { name: i18n.t("menu:editQuantity", { name: "塩" }) }));
    await user.click(getByRole("button", { name: i18n.t("common:save") }));
    expect(onSaveQuantity).toHaveBeenCalledWith({ quantity: null, unit: null });
  });

  it("キャンセルで編集をやめる", () => {
    const onSaveQuantity = mock(() => {});
    const { getByRole, queryByLabelText } = render(
      <MenuIngredientRow
        ingredient={ingredientWithItem}
        linkedItem={salmonItem}
        onSaveQuantity={onSaveQuantity}
        onOpenLinkPicker={() => {}}
      />,
      { wrapper },
    );
    fireEvent.click(getByRole("button", { name: i18n.t("menu:editQuantity", { name: "鮭" }) }));
    fireEvent.click(getByRole("button", { name: i18n.t("common:cancel") }));
    expect(queryByLabelText(i18n.t("menu:quantity"))).toBeNull();
    expect(onSaveQuantity).not.toHaveBeenCalled();
  });
});
