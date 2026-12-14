import { render } from "@testing-library/react";
import { describe, expect, it } from "bun:test";
import { type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import { menuImportSlotKey } from "@/lib/menuImport";
import type { MenuImportPayload } from "@/types/menu";

import i18n from "../../lib/i18n";
import { expectNoA11yViolations } from "../../test/a11y";
import { MenuImportPreview } from "./MenuImportPreview";

const wrapper = ({ children }: { children: ReactNode }) => (
  <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
);

const payload: MenuImportPayload = {
  days: [
    {
      date: "2026-12-10",
      meals: { breakfast: [], dinner: [{ name: "鮭の塩焼き" }, { name: "味噌汁" }] },
    },
  ],
};

const noReplacements = { bySlot: {}, total: { recipes: 0, cooked: 0, withImage: 0 } };

describe("MenuImportPreview", () => {
  it("書いた枠の料理名を出し、置き換えが無ければ警告を出さない", async () => {
    const { container, getByText, queryByText } = render(
      <MenuImportPreview payload={payload} replacements={noReplacements} />,
      { wrapper },
    );
    expect(getByText("鮭の塩焼き、味噌汁")).toBeDefined();
    expect(getByText(i18n.t("menu:importPreviewEmptySlot"))).toBeDefined();
    expect(queryByText(i18n.t("menu:importReplaceSummary", { count: 1 }))).toBeNull();
    await expectNoA11yViolations(container);
  });

  it("置き換わる枠には件数と作った記録・写真の件数を出す (#1354)", async () => {
    const { container, getByText } = render(
      <MenuImportPreview
        payload={payload}
        replacements={{
          bySlot: {
            [menuImportSlotKey("2026-12-10", "dinner")]: { recipes: 2, cooked: 1, withImage: 0 },
            [menuImportSlotKey("2026-12-10", "breakfast")]: {
              recipes: 1,
              cooked: 0,
              withImage: 1,
            },
          },
          total: { recipes: 3, cooked: 1, withImage: 1 },
        }}
      />,
      { wrapper },
    );
    expect(getByText(i18n.t("menu:importReplaceSummary", { count: 3 }))).toBeDefined();
    expect(
      getByText(
        `${i18n.t("menu:importReplaceSlot", { count: 2 })} · ${i18n.t("menu:importReplaceCooked", { count: 1 })}`,
      ),
    ).toBeDefined();
    expect(
      getByText(
        `${i18n.t("menu:importReplaceSlot", { count: 1 })} · ${i18n.t("menu:importReplaceImages", { count: 1 })}`,
      ),
    ).toBeDefined();
    await expectNoA11yViolations(container);
  });

  it("確認中はその旨を status で出す (#1354)", () => {
    const { getByRole } = render(<MenuImportPreview payload={payload} replacements={null} />, {
      wrapper,
    });
    expect(getByRole("status").textContent).toBe(i18n.t("menu:importReplaceChecking"));
  });

  it("確認に失敗したら、既存のレシピが削除されうることを伝える (#1354)", () => {
    const { getByText, queryByRole } = render(
      <MenuImportPreview payload={payload} replacements={null} checkFailed />,
      { wrapper },
    );
    expect(getByText(i18n.t("menu:importReplaceCheckFailed"))).toBeDefined();
    expect(queryByRole("status")).toBeNull();
  });
});
