import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render } from "@testing-library/react";
import { describe, expect, mock, test } from "bun:test";
import { createElement, type ReactNode } from "react";

const signedPaths: string[] = [];
const createSignedUrlMock = mock((path: string) => {
  signedPaths.push(path);
  return Promise.resolve({ data: { signedUrl: "https://signed.example/menu.webp" }, error: null });
});
const buckets: string[] = [];
const storageFromMock = mock((bucket: string) => {
  buckets.push(bucket);
  return { createSignedUrl: createSignedUrlMock };
});

mock.module("@/lib/supabase", () => ({
  supabase: { storage: { from: storageFromMock } },
}));

const { MenuRecipeImage } = await import("@/components/atoms/MenuRecipeImage");

const wrapper = ({ children }: { children: ReactNode }) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return createElement(QueryClientProvider, { client: queryClient }, children);
};

describe("MenuRecipeImage", () => {
  test("imagePath がなければアイコンを出し、signed URL は取りに行かない", () => {
    createSignedUrlMock.mockClear();
    const { container, getByTestId } = render(<MenuRecipeImage imagePath={null} />, { wrapper });
    expect(container.querySelector("img")).toBeNull();
    expect(getByTestId("menu-recipe-image-fallback")).toBeTruthy();
    expect(createSignedUrlMock).not.toHaveBeenCalled();
  });

  test("imagePath があれば menu-images の signed URL で表示する", async () => {
    createSignedUrlMock.mockClear();
    const { findByRole } = render(<MenuRecipeImage imagePath="hh/r1.webp" alt="鮭の塩焼き" />, {
      wrapper,
    });
    const img = await findByRole("img", { name: "鮭の塩焼き" });
    expect(img.getAttribute("src")).toBe("https://signed.example/menu.webp");
    expect(buckets).toContain("menu-images");
    expect(signedPaths).toContain("hh/r1.webp");
  });

  test("src を渡したら signed URL を取りに行かない", () => {
    createSignedUrlMock.mockClear();
    const { container } = render(
      <MenuRecipeImage imagePath="hh/r1.webp" src="https://example.com/a.jpg" />,
      { wrapper },
    );
    expect(container.querySelector("img")?.getAttribute("src")).toBe("https://example.com/a.jpg");
    expect(createSignedUrlMock).not.toHaveBeenCalled();
  });

  test("読み込みに失敗したらアイコンに切り替える", () => {
    const { container, getByTestId } = render(
      <MenuRecipeImage imagePath="hh/r1.webp" src="https://example.com/broken.jpg" />,
      { wrapper },
    );
    fireEvent.error(container.querySelector("img")!);
    expect(container.querySelector("img")).toBeNull();
    expect(getByTestId("menu-recipe-image-fallback")).toBeTruthy();
  });
});
