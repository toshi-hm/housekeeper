import "@/lib/i18n";

import { render } from "@testing-library/react";
import { describe, expect, test } from "bun:test";

import { FrozenBadge } from "./FrozenBadge";

describe("FrozenBadge", () => {
  test("hides when no active lot is frozen", () => {
    expect(render(<FrozenBadge count={0} />).container.textContent).toBe("");
  });
  test("displays the number of frozen lots", () => {
    expect(render(<FrozenBadge count={2} />).container.textContent).toContain("2");
  });
});
