import { render } from "@testing-library/react";
import { describe, expect, it } from "bun:test";
import { type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import type { RecipeSuggestion } from "../../hooks/useRecipeSuggestions";
import i18n from "../../lib/i18n";
import { expectNoA11yViolations } from "../../test/a11y";
import { ExpiryRecipeSuggestions } from "./ExpiryRecipeSuggestions";

const wrapper = ({ children }: { children: ReactNode }) => (
  <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
);

const recipes: RecipeSuggestion[] = [
  {
    id: "r1",
    title: "Tomato pasta",
    url: "https://example.com/r1",
    imageUrl: "https://example.com/r1.jpg",
  },
  { id: "r2", title: "Egg soup", url: "https://example.com/r2", imageUrl: null },
];

describe("ExpiryRecipeSuggestions", () => {
  it("shows a loading placeholder hidden from assistive tech while loading", () => {
    const { container, queryByRole } = render(
      <ExpiryRecipeSuggestions isLoading suggestions={recipes} />,
      { wrapper },
    );
    const placeholder = container.firstElementChild;
    expect(placeholder).not.toBeNull();
    expect(placeholder?.getAttribute("aria-hidden")).toBe("true");
    // 読み込み中は提案を出さない（suggestions が渡されていても）
    expect(queryByRole("link")).toBeNull();
  });

  it("renders nothing when there are no suggestions", () => {
    const { container } = render(<ExpiryRecipeSuggestions isLoading={false} suggestions={[]} />, {
      wrapper,
    });
    expect(container.firstChild).toBeNull();
  });

  it("renders one external link per suggestion that opens in a new tab safely", () => {
    const { getAllByRole } = render(
      <ExpiryRecipeSuggestions isLoading={false} suggestions={recipes} />,
      { wrapper },
    );
    const links = getAllByRole("link");
    expect(links).toHaveLength(2);
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "https://example.com/r1",
      "https://example.com/r2",
    ]);
    for (const link of links) {
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    }
    expect(links[0]?.textContent).toContain("Tomato pasta");
    expect(links[1]?.textContent).toContain("Egg soup");
  });

  it("shows the image only when an imageUrl is present, as a decorative image", () => {
    const { getAllByRole, container } = render(
      <ExpiryRecipeSuggestions isLoading={false} suggestions={recipes} />,
      { wrapper },
    );
    const [withImage, withoutImage] = getAllByRole("link");
    const img = withImage?.querySelector("img");
    expect(img?.getAttribute("src")).toBe("https://example.com/r1.jpg");
    expect(img?.getAttribute("alt")).toBe("");
    expect(withoutImage?.querySelector("img")).toBeNull();
    expect(container.querySelectorAll("img")).toHaveLength(1);
  });

  it("has no axe-core accessibility violations", async () => {
    const { container } = render(
      <ExpiryRecipeSuggestions isLoading={false} suggestions={recipes} />,
      { wrapper },
    );
    await expectNoA11yViolations(container);
  });
});
