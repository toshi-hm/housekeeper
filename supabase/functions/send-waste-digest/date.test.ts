import assert from "node:assert/strict";
import {
  isWasteDigestDue,
  localMidnightToInstant,
  notifyHourOf,
  zonedNow,
  zonedNowHour,
} from "./date.ts";
import { targetWeekStartDateString } from "./weeklyDigest.ts";

Deno.test("zonedNowHour - returns an hour in range 0-23 for a valid IANA timezone", () => {
  const hour = zonedNowHour("Asia/Tokyo");
  assert.ok(hour >= 0 && hour <= 23);
});

Deno.test("zonedNowHour - falls back to Asia/Tokyo for an invalid timezone string", () => {
  const now = new Date("2026-12-20T23:00:00Z");
  assert.strictEqual(zonedNowHour("Not/A_Zone", now), zonedNowHour("Asia/Tokyo", now));
});

Deno.test("zonedNow - 日曜 23:00 UTC は JST では月曜 8 時・暦日は月曜", () => {
  const zoned = zonedNow("Asia/Tokyo", new Date("2026-12-20T23:00:00Z"));
  assert.strictEqual(zoned.weekday, 1);
  assert.strictEqual(zoned.hour, 8);
  assert.strictEqual(zoned.localDate.toISOString(), "2026-12-21T00:00:00.000Z");
});

Deno.test("zonedNow - 深夜 0 時は 0 として返す", () => {
  const zoned = zonedNow("UTC", new Date("2026-12-21T00:30:00Z"));
  assert.strictEqual(zoned.hour, 0);
  assert.strictEqual(zoned.weekday, 1);
});

Deno.test("zonedNow - 西側のタイムゾーンでは UTC の月曜でも日曜になる", () => {
  const zoned = zonedNow("America/Los_Angeles", new Date("2026-12-21T03:00:00Z"));
  assert.strictEqual(zoned.weekday, 0);
  assert.strictEqual(zoned.localDate.toISOString(), "2026-12-20T00:00:00.000Z");
});

Deno.test("notifyHourOf - 未設定・不正値は 8 時", () => {
  assert.strictEqual(notifyHourOf(null), 8);
  assert.strictEqual(notifyHourOf("xx:00"), 8);
  assert.strictEqual(notifyHourOf("25:00"), 8);
  assert.strictEqual(notifyHourOf("07:30"), 7);
});

Deno.test("isWasteDigestDue - 既定設定(JST・8時)は月曜 8 時 JST に送る (#1378)", () => {
  const mondayMorning = zonedNow("Asia/Tokyo", new Date("2026-12-20T23:00:00Z"));
  assert.strictEqual(isWasteDigestDue(mondayMorning, null), true);
  assert.strictEqual(isWasteDigestDue(mondayMorning, "08:00"), true);
});

Deno.test("isWasteDigestDue - 火曜 8 時 JST には送らない (#1378)", () => {
  const tuesdayMorning = zonedNow("Asia/Tokyo", new Date("2026-12-21T23:00:00Z"));
  assert.strictEqual(isWasteDigestDue(tuesdayMorning, "08:00"), false);
});

Deno.test("isWasteDigestDue - 月曜でも notify_at の時と違えば送らない", () => {
  const mondayNine = zonedNow("Asia/Tokyo", new Date("2026-12-21T00:00:00Z"));
  assert.strictEqual(isWasteDigestDue(mondayNine, "08:00"), false);
  assert.strictEqual(isWasteDigestDue(mondayNine, "09:00"), true);
});

Deno.test("zonedNow.localDate - JST の月曜朝は直前の月曜始まりの週を対象にする (#1378)", () => {
  const zoned = zonedNow("Asia/Tokyo", new Date("2026-12-20T23:00:00Z"));
  // UTC の現在時刻(日曜)を使うと 2026-12-07 の週になってしまう
  assert.strictEqual(targetWeekStartDateString(new Date("2026-12-20T23:00:00Z")), "2026-12-07");
  assert.strictEqual(targetWeekStartDateString(zoned.localDate), "2026-12-14");
});

Deno.test(
  "localMidnightToInstant - converts a JST calendar day to 15:00 UTC of the previous day (#1396)",
  () => {
    const instant = localMidnightToInstant("Asia/Tokyo", new Date("2026-12-21T00:00:00Z"));
    assert.strictEqual(instant.toISOString(), "2026-12-20T15:00:00.000Z");
  },
);

Deno.test("localMidnightToInstant - handles negative offsets (#1396)", () => {
  const instant = localMidnightToInstant("America/Los_Angeles", new Date("2026-12-21T00:00:00Z"));
  assert.strictEqual(instant.toISOString(), "2026-12-21T08:00:00.000Z");
});

Deno.test(
  "localMidnightToInstant - uses the offset in effect on a DST transition day (#1396)",
  () => {
    // 2026-03-08 is the US spring-forward day (02:00 PST -> 03:00 PDT); midnight is still PST.
    assert.strictEqual(
      localMidnightToInstant("America/Los_Angeles", new Date("2026-03-08T00:00:00Z")).toISOString(),
      "2026-03-08T08:00:00.000Z",
    );
    // The next day starts in PDT (UTC-7).
    assert.strictEqual(
      localMidnightToInstant("America/Los_Angeles", new Date("2026-03-09T00:00:00Z")).toISOString(),
      "2026-03-09T07:00:00.000Z",
    );
  },
);

Deno.test(
  "localMidnightToInstant - falls back to Asia/Tokyo for an invalid timezone (#1396)",
  () => {
    const instant = localMidnightToInstant("Not/A_Zone", new Date("2026-12-21T00:00:00Z"));
    assert.strictEqual(instant.toISOString(), "2026-12-20T15:00:00.000Z");
  },
);
