import { fireEvent, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, mock } from "bun:test";
import { type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import {
  ingredientWithItem,
  ingredientWithoutItem,
  menuFixtureItems,
} from "@/components/organisms/menu.fixtures";

import i18n from "../../lib/i18n";
import { expectNoA11yViolations } from "../../test/a11y";
import { MenuItemLinkPicker } from "./MenuItemLinkPicker";

const wrapper = ({ children }: { children: ReactNode }) => (
  <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
);

describe("MenuItemLinkPicker", () => {
  it("閉じているときは何も出さない", () => {
    const { container } = render(
      <MenuItemLinkPicker
        open={false}
        ingredient={ingredientWithoutItem}
        items={menuFixtureItems}
        onLink={() => {}}
        onUnlink={() => {}}
        onClose={() => {}}
      />,
      { wrapper },
    );
    expect(container.firstChild).toBeNull();
  });

  it("食材名で検索した候補から選び、単位が同じなら量を初期値にして紐づける", async () => {
    const onLink = mock(() => {});
    const { getByRole, queryByRole, getByLabelText } = render(
      <MenuItemLinkPicker
        open
        ingredient={{ ...ingredientWithoutItem, name: "鮭", quantity: 2, unit: "切れ" }}
        items={menuFixtureItems}
        onLink={onLink}
        onUnlink={() => {}}
        onClose={() => {}}
      />,
      { wrapper },
    );
    // 初期検索語 = 食材名 → 米は出ない
    expect(queryByRole("button", { name: /米/ })).toBeNull();
    // 未紐づけなので「紐づけを外す」は出ない
    expect(queryByRole("button", { name: i18n.t("menu:unlink") })).toBeNull();
    fireEvent.click(getByRole("button", { name: /鮭/ }));
    expect((getByLabelText(/切れ/) as HTMLInputElement).value).toBe("2");
    fireEvent.click(getByRole("button", { name: i18n.t("menu:link") }));
    expect(onLink).toHaveBeenCalledWith({ item_id: "item-salmon", consume_amount: 2 });
  });

  it("単位が違うアイテムは減らす量が空で、未入力ならエラー", async () => {
    const user = userEvent.setup();
    const onLink = mock(() => {});
    const { getByRole, getByLabelText } = render(
      <MenuItemLinkPicker
        open
        ingredient={{ ...ingredientWithoutItem, name: "米", quantity: 1, unit: "合" }}
        items={menuFixtureItems}
        onLink={onLink}
        onUnlink={() => {}}
        onClose={() => {}}
      />,
      { wrapper },
    );
    await user.click(getByRole("button", { name: /米/ }));
    expect((getByLabelText(/g/) as HTMLInputElement).value).toBe("");
    await user.click(getByRole("button", { name: i18n.t("menu:link") }));
    expect(onLink).not.toHaveBeenCalled();
    expect(getByRole("alert").textContent).toBe(i18n.t("menu:consumeAmountInvalid"));
    await user.type(getByLabelText(/g/), "150");
    await user.click(getByRole("button", { name: i18n.t("menu:link") }));
    expect(onLink).toHaveBeenCalledWith({ item_id: "item-rice", consume_amount: 150 });
  });

  it("紐づき済みなら選択状態で開き、「紐づけを外す」で onUnlink", async () => {
    const onUnlink = mock(() => {});
    const { getByRole, container } = render(
      <MenuItemLinkPicker
        open
        ingredient={ingredientWithItem}
        items={menuFixtureItems}
        onLink={() => {}}
        onUnlink={onUnlink}
        onClose={() => {}}
      />,
      { wrapper },
    );
    expect(getByRole("button", { name: /鮭/ }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(getByRole("button", { name: i18n.t("menu:unlink") }));
    expect(onUnlink).toHaveBeenCalledTimes(1);
    await expectNoA11yViolations(container);
  });

  it("候補がなければ案内を出し、紐づけボタンは無効", () => {
    const { getByText, getByRole } = render(
      <MenuItemLinkPicker
        open
        ingredient={ingredientWithoutItem}
        items={menuFixtureItems}
        onLink={() => {}}
        onUnlink={() => {}}
        onClose={() => {}}
      />,
      { wrapper },
    );
    expect(getByText(i18n.t("menu:linkPickerNoResults"))).toBeDefined();
    expect(getByRole("button", { name: i18n.t("menu:link") }).hasAttribute("disabled")).toBe(true);
  });

  it("閉じるボタンで onClose", () => {
    const onClose = mock(() => {});
    const { getByRole } = render(
      <MenuItemLinkPicker
        open
        ingredient={ingredientWithoutItem}
        items={menuFixtureItems}
        onLink={() => {}}
        onUnlink={() => {}}
        onClose={onClose}
      />,
      { wrapper },
    );
    fireEvent.click(getByRole("button", { name: i18n.t("common:close") }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
