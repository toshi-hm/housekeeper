import assert from "node:assert/strict";
import { localMidnightToInstant } from "./date.ts";
import {
  computeWeeklyWasteDigest,
  countWasteInWeek,
  targetWeekStartDateString,
} from "./weeklyDigest.ts";

// Monday. Mirrors src/types/stats.test.ts's computeWeeklyWasteDigest coverage
// (kept lighter here — see that file for the exhaustive cases; this only
// guards against the two implementations drifting apart).
const now = new Date("2026-09-07T08:00:00Z");

Deno.test("computeWeeklyWasteDigest - zero/empty result when there are no waste logs", () => {
  const result = computeWeeklyWasteDigest([], now);
  assert.deepStrictEqual(result, {
    currentWeekCount: 0,
    previousWeekCount: 0,
    changePercent: null,
    topWasted: [],
  });
});

Deno.test("computeWeeklyWasteDigest - computes week-over-week percentage and top-3 ranking", () => {
  const items = [
    { name: "卵", deleted_at: "2026-09-01T00:00:00Z" },
    { name: "卵", deleted_at: "2026-09-02T00:00:00Z" },
    { name: "牛乳", deleted_at: "2026-09-03T00:00:00Z" },
    { name: "卵", deleted_at: "2026-08-25T00:00:00Z" },
  ];
  const result = computeWeeklyWasteDigest(items, now);
  assert.strictEqual(result.currentWeekCount, 3);
  assert.strictEqual(result.previousWeekCount, 1);
  assert.strictEqual(result.changePercent, 200);
  assert.deepStrictEqual(result.topWasted, [
    { name: "卵", count: 2 },
    { name: "牛乳", count: 1 },
  ]);
});

Deno.test(
  "computeWeeklyWasteDigest - a no-waste target week returns 0 with a defined comparison",
  () => {
    const items = [
      { name: "卵", deleted_at: "2026-08-25T00:00:00Z" },
      { name: "牛乳", deleted_at: "2026-08-26T00:00:00Z" },
    ];
    const result = computeWeeklyWasteDigest(items, now);
    assert.strictEqual(result.currentWeekCount, 0);
    assert.strictEqual(result.previousWeekCount, 2);
    assert.strictEqual(result.changePercent, -100);
    assert.deepStrictEqual(result.topWasted, []);
  },
);

Deno.test(
  "targetWeekStartDateString - resolves the Monday that starts the completed target week",
  () => {
    assert.strictEqual(targetWeekStartDateString(now), "2026-08-31");
  },
);

Deno.test(
  "targetWeekStartDateString - is stable across any day within the same current week",
  () => {
    const midweek = new Date("2026-09-10T23:00:00Z"); // Thursday, same week as `now`
    assert.strictEqual(targetWeekStartDateString(midweek), "2026-08-31");
  },
);

// #1396: JST の月曜 08:00（= 日曜 23:00 UTC）に送るとき、週の境界は JST の月曜 0 時。
const jstMonday = new Date("2026-12-21T00:00:00Z"); // zonedNow().localDate（JST 12/21）
const toJst = (localMidnight: Date) => localMidnightToInstant("Asia/Tokyo", localMidnight);

Deno.test(
  "computeWeeklyWasteDigest - uses the user's local Monday 00:00 as the week boundary (#1396)",
  () => {
    const items = [
      // JST 12/14(月) 00:30 → 対象週（UTC 区切りでは前週に入っていた）
      { name: "週初め", deleted_at: "2026-12-13T15:30:00Z" },
      // JST 12/20(日) 23:30 → 対象週
      { name: "週末", deleted_at: "2026-12-20T14:30:00Z" },
      // JST 12/21(月) 00:30 → 今週（対象外。UTC 区切りでは対象週に入っていた）
      { name: "翌週", deleted_at: "2026-12-20T15:30:00Z" },
      // JST 12/13(日) 23:30 → 前週
      { name: "前週", deleted_at: "2026-12-13T14:30:00Z" },
    ];
    const result = computeWeeklyWasteDigest(items, jstMonday, toJst);
    assert.strictEqual(result.currentWeekCount, 2);
    assert.strictEqual(result.previousWeekCount, 1);
    assert.deepStrictEqual(
      result.topWasted.map((item) => item.name).sort(),
      ["週初め", "週末"].sort(),
    );
  },
);

Deno.test(
  "computeWeeklyWasteDigest - a waste right after the Monday send falls into the next week (#1396)",
  () => {
    // 12/21 08:30 JST の廃棄は、12/21 の送信では数えず、12/28 の送信で数える。
    const items = [{ name: "牛乳", deleted_at: "2026-12-20T23:30:00Z" }];
    assert.strictEqual(computeWeeklyWasteDigest(items, jstMonday, toJst).currentWeekCount, 0);
    const nextMonday = new Date("2026-12-28T00:00:00Z");
    assert.strictEqual(computeWeeklyWasteDigest(items, nextMonday, toJst).currentWeekCount, 1);
  },
);

Deno.test("countWasteInWeek (#1563) - 利用者のタイムゾーンの月曜 0 時から 7 日間を数える", () => {
  const items = [
    { name: "前の週", deleted_at: "2026-08-30T14:59:59Z" },
    { name: "月曜 0 時", deleted_at: "2026-08-30T15:00:00Z" },
    { name: "日曜の終わり", deleted_at: "2026-09-06T14:59:59Z" },
    { name: "次の週", deleted_at: "2026-09-06T15:00:00Z" },
  ];
  const count = countWasteInWeek(items, "2026-08-31", (localMidnight) =>
    localMidnightToInstant("Asia/Tokyo", localMidnight),
  );
  assert.strictEqual(count, 2);
});
