import assert from "node:assert/strict";
import {
  filterNotificationItems,
  isScheduledNotificationHour,
  notificationItemKey,
} from "./scheduledNotificationRetry.ts";

Deno.test("scheduled retry permits only the configured local hour and next two hours", () => {
  assert.deepEqual(
    Array.from({ length: 24 }, (_, hour) => hour).filter((hour) =>
      isScheduledNotificationHour(8, hour),
    ),
    [8, 9, 10],
  );
  assert.equal(isScheduledNotificationHour(22, 23), true);
  assert.equal(isScheduledNotificationHour(22, 0), false);
  assert.equal(isScheduledNotificationHour(23, 23), true);
  assert.equal(isScheduledNotificationHour(23, 0), false);
  assert.equal(isScheduledNotificationHour(NaN, 8), false);
});

Deno.test("retry only includes original still-eligible IDs and alert categories", () => {
  const claimed = new Set([notificationItemKey("expiry", "a"), notificationItemKey("opened", "b")]);
  const items = [{ id: "a" }, { id: "b" }, { id: "new" }];
  assert.deepEqual(filterNotificationItems(items, "expiry", claimed), [{ id: "a" }]);
  assert.deepEqual(filterNotificationItems(items, "opened", claimed), [{ id: "b" }]);
  assert.deepEqual(filterNotificationItems(items, "warranty", claimed), []);
});
