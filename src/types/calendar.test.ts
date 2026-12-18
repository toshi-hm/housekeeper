import { describe, expect, test } from "bun:test";

import { calendarCheckCutoff, computeCalendarDelta } from "@/types/calendar";

const ymd = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

describe("calendarCheckCutoff (#1387)", () => {
  test("月の前半は月末が上限", () => {
    expect(ymd(calendarCheckCutoff(new Date(2026, 11, 3)))).toBe("2026-12-31");
  });

  test("月末の週は「今週」欄に入る翌月初めまでを上限にする", () => {
    // 12/28 の 7 日後は 1/4。「今週」欄の 1/2 期限のロットも消費できる
    expect(ymd(calendarCheckCutoff(new Date(2026, 11, 28)))).toBe("2027-01-04");
  });

  test("ちょうど 7 日後が月末なら月末", () => {
    expect(ymd(calendarCheckCutoff(new Date(2026, 11, 24)))).toBe("2026-12-31");
  });

  test("2 月の月末の週", () => {
    expect(ymd(calendarCheckCutoff(new Date(2027, 1, 25)))).toBe("2027-03-04");
  });
});

describe("computeCalendarDelta", () => {
  test("未開封は units × 内容量", () => {
    expect(computeCalendarDelta(2, null, 500)).toBe(1000);
  });

  test("開封済みは残りの未開封分 + 開封中の残量", () => {
    expect(computeCalendarDelta(2, 120, 500)).toBe(620);
  });
});
