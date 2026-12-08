import { render } from "@testing-library/react";
import { describe, expect, it } from "bun:test";
import { type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import i18n from "../../lib/i18n";
import { expectNoA11yViolations } from "../../test/a11y";
import { MenuMealSection } from "./MenuMealSection";

const wrapper = ({ children }: { children: ReactNode }) => (
  <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
);

describe("MenuMealSection", () => {
  it("空の枠は見出しと「登録なし」を出す", () => {
    const { getByRole, getByText } = render(<MenuMealSection slot="breakfast" isEmpty />, {
      wrapper,
    });
    expect(getByRole("region", { name: i18n.t("menu:slotBreakfast") })).toBeDefined();
    expect(getByText(i18n.t("menu:slotEmpty"))).toBeDefined();
  });

  it("レシピがあるときは子要素を出し「登録なし」は出さない", async () => {
    const { container, getByText, queryByText } = render(
      <MenuMealSection slot="dinner" isEmpty={false}>
        <div>鮭の塩焼き</div>
      </MenuMealSection>,
      { wrapper },
    );
    expect(getByText("鮭の塩焼き")).toBeDefined();
    expect(queryByText(i18n.t("menu:slotEmpty"))).toBeNull();
    expect(getByText(i18n.t("menu:slotDinner"))).toBeDefined();
    await expectNoA11yViolations(container);
  });

  it("昼の枠の見出し", () => {
    const { getByRole } = render(<MenuMealSection slot="lunch" isEmpty />, { wrapper });
    expect(getByRole("heading", { name: i18n.t("menu:slotLunch") })).toBeDefined();
  });
});
