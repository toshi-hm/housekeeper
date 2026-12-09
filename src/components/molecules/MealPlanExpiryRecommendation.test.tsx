import { fireEvent, render } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, mock } from "bun:test";
import { type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import type { RecipeSuggestion } from "@/hooks/useRecipeSuggestions";
import type { RecipeExpiryScore } from "@/types/recipe";

import i18n from "../../lib/i18n";
import { MealPlanExpiryRecommendation } from "./MealPlanExpiryRecommendation";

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

const candidate = (id: string, name: string): RecipeExpiryScore => ({
  recipe: { id, user_id: "u1", name, created_at: "", updated_at: "", items: [] },
  matchingExpiringCount: 1,
});

const suggestion: RecipeSuggestion = {
  id: "s1",
  title: "外部レシピ",
  url: "https://example.com/r/1",
  imageUrl: null,
};

describe("MealPlanExpiryRecommendation", () => {
  it("renders nothing when there are no candidates and nothing is loading", () => {
    const { container } = render(
      <MealPlanExpiryRecommendation
        internalCandidates={[]}
        externalSuggestions={[]}
        isLoadingExternal={false}
        onAssignRecipe={() => {}}
      />,
      { wrapper },
    );
    expect(container.firstChild).toBeNull();
  });

  it("lists internal candidates and assigns the clicked recipe", () => {
    const onAssign = mock<(id: string) => void>(() => {});
    const { getByText, getByRole } = render(
      <MealPlanExpiryRecommendation
        internalCandidates={[candidate("r1", "カレー"), candidate("r2", "シチュー")]}
        externalSuggestions={[suggestion]}
        isLoadingExternal={false}
        onAssignRecipe={onAssign}
      />,
      { wrapper },
    );
    expect(getByText("Matching recipes")).toBeTruthy();
    fireEvent.click(getByRole("button", { name: "シチュー" }));
    expect(onAssign).toHaveBeenCalledWith("r2");
  });

  it("prefers internal candidates over external suggestions", () => {
    const { queryByText } = render(
      <MealPlanExpiryRecommendation
        internalCandidates={[candidate("r1", "カレー")]}
        externalSuggestions={[suggestion]}
        isLoadingExternal={false}
        onAssignRecipe={() => {}}
      />,
      { wrapper },
    );
    expect(queryByText("Ideas")).toBeNull();
    expect(queryByText("外部レシピ")).toBeNull();
  });

  it("falls back to external suggestions as ideas when no internal candidate exists", () => {
    const { getByText, queryByText } = render(
      <MealPlanExpiryRecommendation
        internalCandidates={[]}
        externalSuggestions={[suggestion]}
        isLoadingExternal={false}
        onAssignRecipe={() => {}}
      />,
      { wrapper },
    );
    expect(getByText("Ideas")).toBeTruthy();
    expect(getByText("外部レシピ")).toBeTruthy();
    expect(queryByText("Matching recipes")).toBeNull();
  });

  it("shows the ideas heading while external suggestions are loading", () => {
    const { getByText } = render(
      <MealPlanExpiryRecommendation
        internalCandidates={[]}
        externalSuggestions={[]}
        isLoadingExternal
        onAssignRecipe={() => {}}
      />,
      { wrapper },
    );
    expect(getByText("Ideas")).toBeTruthy();
  });
});
