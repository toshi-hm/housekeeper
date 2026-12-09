import { fireEvent, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeAll, describe, expect, it, mock } from "bun:test";
import { type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import i18n from "../../lib/i18n";
import { type MealSlotAssignmentValues, MealSlotRecipePicker } from "./MealSlotRecipePicker";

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

const RECIPES = [
  { id: "r1", name: "カレー" },
  { id: "r2", name: "シチュー" },
];

describe("MealSlotRecipePicker", () => {
  it("submits the first recipe by default", () => {
    const onSubmit = mock<(v: MealSlotAssignmentValues) => void>(() => {});
    const { getByRole } = render(
      <MealSlotRecipePicker availableRecipes={RECIPES} onSubmit={onSubmit} onCancel={() => {}} />,
      { wrapper },
    );
    fireEvent.click(getByRole("button", { name: "Save" }));
    expect(onSubmit).toHaveBeenCalledWith({ recipe_id: "r1", note: null });
  });

  it("submits the recipe chosen in the select", () => {
    const onSubmit = mock<(v: MealSlotAssignmentValues) => void>(() => {});
    const { getByRole } = render(
      <MealSlotRecipePicker availableRecipes={RECIPES} onSubmit={onSubmit} onCancel={() => {}} />,
      { wrapper },
    );
    fireEvent.change(getByRole("combobox"), { target: { value: "r2" } });
    fireEvent.click(getByRole("button", { name: "Save" }));
    expect(onSubmit).toHaveBeenCalledWith({ recipe_id: "r2", note: null });
  });

  it("starts in note mode when only an initial note is given", () => {
    const { getByRole, queryByRole } = render(
      <MealSlotRecipePicker
        availableRecipes={RECIPES}
        initialNote="外食"
        onSubmit={() => {}}
        onCancel={() => {}}
      />,
      { wrapper },
    );
    expect(queryByRole("combobox")).toBeNull();
    expect((getByRole("textbox") as HTMLInputElement).value).toBe("外食");
  });

  it("submits a trimmed note in note mode and clears recipe_id", async () => {
    const user = userEvent.setup();
    const onSubmit = mock<(v: MealSlotAssignmentValues) => void>(() => {});
    const { getByRole } = render(
      <MealSlotRecipePicker availableRecipes={RECIPES} onSubmit={onSubmit} onCancel={() => {}} />,
      { wrapper },
    );
    await user.click(getByRole("button", { name: "Note only" }));
    await user.type(getByRole("textbox"), "  外食  ");
    await user.click(getByRole("button", { name: "Save" }));
    expect(onSubmit).toHaveBeenCalledWith({ recipe_id: null, note: "外食" });
  });

  it("disables save for a blank note", async () => {
    const user = userEvent.setup();
    const onSubmit = mock<(v: MealSlotAssignmentValues) => void>(() => {});
    const { getByRole } = render(
      <MealSlotRecipePicker availableRecipes={RECIPES} onSubmit={onSubmit} onCancel={() => {}} />,
      { wrapper },
    );
    await user.click(getByRole("button", { name: "Note only" }));
    await user.type(getByRole("textbox"), "   ");
    const save = getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(save);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("shows an empty message and disables recipe mode when no recipes exist", () => {
    const { getByText, getByRole } = render(
      <MealSlotRecipePicker availableRecipes={[]} onSubmit={() => {}} onCancel={() => {}} />,
      { wrapper },
    );
    expect(getByText("You don't have any recipes yet")).toBeTruthy();
    expect((getByRole("button", { name: "Choose a recipe" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("disables save and cancel while submitting", () => {
    const { getByRole } = render(
      <MealSlotRecipePicker
        availableRecipes={RECIPES}
        isSubmitting
        onSubmit={() => {}}
        onCancel={() => {}}
      />,
      { wrapper },
    );
    expect((getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    expect((getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("calls onCancel", () => {
    const onCancel = mock(() => {});
    const { getByRole } = render(
      <MealSlotRecipePicker availableRecipes={RECIPES} onSubmit={() => {}} onCancel={onCancel} />,
      { wrapper },
    );
    fireEvent.click(getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
