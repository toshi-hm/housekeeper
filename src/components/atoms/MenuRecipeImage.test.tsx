import { fireEvent, render } from "@testing-library/react";
import { describe, expect, test } from "bun:test";

import { MenuRecipeImage } from "@/components/atoms/MenuRecipeImage";

describe("MenuRecipeImage", () => {
  test("src がなければアイコンを出す", () => {
    const { container, getByTestId } = render(<MenuRecipeImage src={null} />);
    expect(container.querySelector("img")).toBeNull();
    expect(getByTestId("menu-recipe-image-fallback")).toBeTruthy();
  });

  test("src があれば画像を出す", () => {
    const { getByRole } = render(
      <MenuRecipeImage src="https://signed.example/menu.webp" alt="鮭の塩焼き" />,
    );
    expect(getByRole("img", { name: "鮭の塩焼き" }).getAttribute("src")).toBe(
      "https://signed.example/menu.webp",
    );
  });

  test("読み込みに失敗したらアイコンに切り替え、URL が変われば画像に戻る", () => {
    const { container, getByTestId, rerender } = render(
      <MenuRecipeImage src="https://example.com/broken.jpg" />,
    );
    fireEvent.error(container.querySelector("img")!);
    expect(container.querySelector("img")).toBeNull();
    expect(getByTestId("menu-recipe-image-fallback")).toBeTruthy();

    rerender(<MenuRecipeImage src="https://example.com/ok.jpg" />);
    expect(container.querySelector("img")?.getAttribute("src")).toBe("https://example.com/ok.jpg");
  });
});
