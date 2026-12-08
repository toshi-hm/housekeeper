import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, mock } from "bun:test";
import { type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import i18n from "../../lib/i18n";
import { expectNoA11yViolations } from "../../test/a11y";
import { MenuDateNavigator } from "./MenuDateNavigator";

const wrapper = ({ children }: { children: ReactNode }) => (
  <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
);

describe("MenuDateNavigator", () => {
  it("今日を表示しているときは「今日」ボタンを出さない", () => {
    const { queryByRole, getByText } = render(
      <MenuDateNavigator
        date="2026-12-08"
        today="2026-12-08"
        onPrev={() => {}}
        onNext={() => {}}
        onToday={() => {}}
      />,
      { wrapper },
    );
    expect(queryByRole("button", { name: i18n.t("menu:goToToday") })).toBeNull();
    expect(getByText(i18n.t("menu:today"))).toBeDefined();
  });

  it("前後・今日ボタンでコールバックが呼ばれる", () => {
    const onPrev = mock(() => {});
    const onNext = mock(() => {});
    const onToday = mock(() => {});
    const { getByRole } = render(
      <MenuDateNavigator
        date="2026-12-10"
        today="2026-12-08"
        onPrev={onPrev}
        onNext={onNext}
        onToday={onToday}
      />,
      { wrapper },
    );
    fireEvent.click(getByRole("button", { name: i18n.t("menu:prevDay") }));
    fireEvent.click(getByRole("button", { name: i18n.t("menu:nextDay") }));
    fireEvent.click(getByRole("button", { name: i18n.t("menu:goToToday") }));
    expect(onPrev).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(onToday).toHaveBeenCalledTimes(1);
  });

  it("日付を time 要素で表示し、a11y 違反がない", async () => {
    const { container } = render(
      <MenuDateNavigator
        date="2026-12-10"
        today="2026-12-08"
        onPrev={() => {}}
        onNext={() => {}}
        onToday={() => {}}
      />,
      { wrapper },
    );
    expect(container.querySelector("time")?.getAttribute("dateTime")).toBe("2026-12-10");
    await expectNoA11yViolations(container);
  });
});
