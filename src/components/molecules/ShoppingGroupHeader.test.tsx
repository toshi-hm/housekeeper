import { render } from "@testing-library/react";
import { describe, expect, it } from "bun:test";

import { ShoppingGroupHeader } from "./ShoppingGroupHeader";

describe("ShoppingGroupHeader", () => {
  it("shows the category name and count", () => {
    const { getByRole, getByText } = render(
      <ShoppingGroupHeader name="野菜" color="#00ff00" count={4} otherLabel="その他" />,
    );
    expect(getByRole("heading", { level: 3 }).textContent).toBe("野菜");
    expect(getByText("4")).toBeTruthy();
  });

  it("falls back to the other label for the uncategorized group", () => {
    const { getByRole } = render(<ShoppingGroupHeader name={null} count={1} otherLabel="その他" />);
    expect(getByRole("heading", { level: 3 }).textContent).toBe("その他");
  });
});
