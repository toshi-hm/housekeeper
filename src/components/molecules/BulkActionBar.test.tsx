import { fireEvent, render } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, mock } from "bun:test";
import { type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import i18n from "../../lib/i18n";
import { BulkActionBar } from "./BulkActionBar";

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

const makeHandlers = () => ({
  onChangeLocation: mock(() => {}),
  onChangeCategory: mock(() => {}),
  onConsume: mock(() => {}),
  onDelete: mock(() => {}),
});

describe("BulkActionBar", () => {
  it("shows the selected count", () => {
    const { getByText } = render(<BulkActionBar selectedCount={3} {...makeHandlers()} />, {
      wrapper,
    });
    expect(getByText("3 selected")).toBeTruthy();
  });

  it("disables every action when nothing is selected", () => {
    const { getAllByRole } = render(<BulkActionBar selectedCount={0} {...makeHandlers()} />, {
      wrapper,
    });
    const buttons = getAllByRole("button");
    expect(buttons).toHaveLength(4);
    for (const button of buttons) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it("disables every action while disabled is set, even with a selection", () => {
    const { getAllByRole } = render(
      <BulkActionBar selectedCount={2} disabled {...makeHandlers()} />,
      { wrapper },
    );
    for (const button of getAllByRole("button")) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it("calls the matching callback for each action", () => {
    const handlers = makeHandlers();
    const { getByRole } = render(<BulkActionBar selectedCount={2} {...handlers} />, { wrapper });
    fireEvent.click(getByRole("button", { name: "Change location" }));
    expect(handlers.onChangeLocation).toHaveBeenCalledTimes(1);
    fireEvent.click(getByRole("button", { name: "Delete" }));
    expect(handlers.onDelete).toHaveBeenCalledTimes(1);
    expect(handlers.onChangeCategory).not.toHaveBeenCalled();
    expect(handlers.onConsume).not.toHaveBeenCalled();
  });
});
