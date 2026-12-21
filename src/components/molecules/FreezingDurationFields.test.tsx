import "@/lib/i18n";

import { render } from "@testing-library/react";
import { describe, expect, mock, test } from "bun:test";

import { expectNoA11yViolations } from "@/test/a11y";
import { areFreezingDurationsValid } from "@/types/item";

import { FreezingDurationFields } from "./FreezingDurationFields";

describe("FreezingDurationFields", () => {
  test("rejects missing, fractional, zero and excessive durations", () => {
    for (const freezeDays of ["", "0", "-1", "1.5", "3651", "no"])
      expect(areFreezingDurationsValid({ freezeDays, thawDays: "2" })).toBe(false);
    expect(areFreezingDurationsValid({ freezeDays: "1", thawDays: "3650" })).toBe(true);
  });
  test("keeps invalid input visible and announces its error", async () => {
    const onChange = mock(() => {});
    const { getAllByRole, rerender } = render(
      <FreezingDurationFields values={{ freezeDays: "0", thawDays: "2" }} onChange={onChange} />,
    );
    const field = getAllByRole("spinbutton")[0]!;
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(field.getAttribute("aria-describedby")).toContain("error");
    rerender(
      <FreezingDurationFields values={{ freezeDays: "14", thawDays: "2" }} onChange={onChange} />,
    );
    expect(field.getAttribute("aria-invalid")).toBe("false");
  });
  test("thawing shows just one editable duration", () => {
    expect(
      render(
        <FreezingDurationFields
          values={{ freezeDays: "30", thawDays: "2" }}
          onChange={() => {}}
          thawOnly
        />,
      ).getAllByRole("spinbutton"),
    ).toHaveLength(1);
  });
  test("has accessible labels and error descriptions", async () => {
    const { container } = render(
      <FreezingDurationFields values={{ freezeDays: "30", thawDays: "2" }} onChange={() => {}} />,
    );
    await expectNoA11yViolations(container);
  });
});
