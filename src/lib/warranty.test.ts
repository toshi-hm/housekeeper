import { describe, expect, it } from "bun:test";

import { buildMergedNotificationContent } from "../../supabase/functions/send-expiry-notifications/content";
import {
  selectWarrantyItems,
  type WarrantyItemRow,
} from "../../supabase/functions/send-expiry-notifications/warrantySelection";
import { isWarrantyDue } from "./warranty";

const today = new Date(2026, 11, 21);
const row: WarrantyItemRow = {
  id: "appliance",
  name: "Vacuum",
  warranty_until: "2027-01-20",
  item_type: "daily_goods",
  categories: null,
  deleted_at: null,
  units: 1,
  opened_remaining: 0,
};

describe("warranty alerts", () => {
  it("includes today and 30 days, excludes expired and 31 days", () => {
    for (const [date, expected] of [
      ["2026-12-20", false],
      ["2026-12-21", true],
      ["2027-01-20", true],
      ["2027-01-21", false],
    ] as const) {
      const item = { ...row, warranty_until: date };
      expect(isWarrantyDue(item, null, today)).toBe(expected);
      expect(selectWarrantyItems([item], "2026-12-21", true).length).toBe(expected ? 1 : 0);
    }
  });
  it("uses category fallback and explicit overrides, omits deleted and empty items", () => {
    expect(isWarrantyDue({ ...row, item_type: null }, { kind: "daily_goods" }, today)).toBe(true);
    expect(isWarrantyDue({ ...row, item_type: "food" }, { kind: "daily_goods" }, today)).toBe(
      false,
    );
    expect(isWarrantyDue({ ...row, deleted_at: "2026-12-20" }, null, today)).toBe(false);
    expect(isWarrantyDue({ ...row, units: 0 }, null, today)).toBe(false);
    expect(isWarrantyDue({ ...row, units: 0, opened_remaining: 1 }, null, today)).toBe(true);
    expect(selectWarrantyItems([row], "2026-12-21", false)).toEqual([]);
    expect(
      selectWarrantyItems(
        [
          { ...row, item_type: "food" },
          { ...row, deleted_at: "deleted" },
          { ...row, units: 0 },
        ],
        "2026-12-21",
        true,
      ),
    ).toEqual([]);
  });
  it("merges warranty and food alerts in both languages, including warranty-only messages", () => {
    for (const language of ["ja", "en"] as const) {
      const content = buildMergedNotificationContent({
        language,
        expiringItems: [],
        openedAlertItems: [],
        warrantyItems: [row],
      });
      expect(content?.title).toContain("1");
      expect(content?.body).toContain("Vacuum");
      expect(content?.emailText).toContain("2027-01-20");
      const merged = buildMergedNotificationContent({
        language,
        expiringItems: [{ id: "food", name: "Milk", expiry_date: "2026-12-21", expiry_type: null }],
        openedAlertItems: [],
        warrantyItems: [row],
      });
      expect(merged?.body).toContain("Milk");
      expect(merged?.body).toContain("Vacuum");
      expect(merged?.title).toContain("30");
    }
  });
});
