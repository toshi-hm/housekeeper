import { describe, expect, it } from "bun:test";

import {
  addDaysToKey,
  formatMenuAmount,
  formatMenuDate,
  formatMenuDateTime,
  isValidDateKey,
  todayJst,
} from "./menuFormat";

describe("menuFormat", () => {
  it("todayJst は JST の暦日を返す（UTC 15:00 以降は翌日）", () => {
    expect(todayJst(new Date("2026-12-08T14:59:00Z"))).toBe("2026-12-08");
    expect(todayJst(new Date("2026-12-08T15:00:00Z"))).toBe("2026-12-09");
  });

  it("isValidDateKey は形式と実在をチェックする", () => {
    expect(isValidDateKey("2026-12-08")).toBe(true);
    expect(isValidDateKey("2024-02-29")).toBe(true);
    expect(isValidDateKey("2026-02-30")).toBe(false);
    expect(isValidDateKey("2026-13-01")).toBe(false);
    expect(isValidDateKey("2026-1-01")).toBe(false);
    expect(isValidDateKey("today")).toBe(false);
  });

  it("addDaysToKey は月・年をまたいで計算する", () => {
    expect(addDaysToKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysToKey("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDaysToKey("2026-12-08", 0)).toBe("2026-12-08");
  });

  it("formatMenuDate は ja で M/D (曜)", () => {
    expect(formatMenuDate("2026-12-08", "ja")).toBe("12/8 (火)");
    expect(formatMenuDate("2026-12-08", "en")).toContain("Dec");
  });

  it("formatMenuDateTime は JST で表示する", () => {
    expect(formatMenuDateTime("2026-12-08T10:02:00Z", "ja")).toContain("19:02");
  });
});

describe("formatMenuAmount", () => {
  it("整数・小数を短く表示する", () => {
    expect(formatMenuAmount(2)).toBe("2");
    expect(formatMenuAmount(0.5)).toBe("0.5");
    expect(formatMenuAmount(1.256)).toBe("1.26");
  });
});
