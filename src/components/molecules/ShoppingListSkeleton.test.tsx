import { render } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import i18n from "../../lib/i18n";
import { ShoppingListSkeleton } from "./ShoppingListSkeleton";

// 他のテストファイルが言語を切り替えても文言が揺れないよう英語に固定する
let previousLanguage = i18n.language;
beforeAll(async () => {
  previousLanguage = i18n.language;
  await i18n.changeLanguage("en");
});
afterAll(async () => {
  await i18n.changeLanguage(previousLanguage);
});

const wrapper = ({ children }: { children: ReactNode }) => (
  <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
);

describe("ShoppingListSkeleton", () => {
  it("exposes a busy status region", () => {
    const { getByRole } = render(<ShoppingListSkeleton />, { wrapper });
    const status = getByRole("status");
    expect(status.getAttribute("aria-busy")).toBe("true");
    expect(status.getAttribute("aria-label")).toBeTruthy();
  });

  it("renders 5 rows by default", () => {
    const { getByRole } = render(<ShoppingListSkeleton />, { wrapper });
    expect(getByRole("status").children).toHaveLength(5);
  });

  it("renders the requested number of rows", () => {
    const { getByRole } = render(<ShoppingListSkeleton count={2} />, { wrapper });
    expect(getByRole("status").children).toHaveLength(2);
  });
});
