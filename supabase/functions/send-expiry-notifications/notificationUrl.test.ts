import assert from "node:assert/strict";

import { buildNotificationTargetUrl } from "./notificationUrl.ts";

Deno.test("buildNotificationTargetUrl (#671) - 1件のみの場合はアイテム詳細へのURLを返す", () => {
  for (const hasExpiringItems of [true, false]) {
    assert.strictEqual(
      buildNotificationTargetUrl({ itemIds: ["item-1"], hasExpiringItems }),
      "/items/item-1",
    );
  }
});

Deno.test("buildNotificationTargetUrl (#671) - 期限の通知を含む複数件はカレンダーへ", () => {
  assert.strictEqual(
    buildNotificationTargetUrl({ itemIds: ["item-1", "item-2"], hasExpiringItems: true }),
    "/calendar",
  );
});

Deno.test(
  "buildNotificationTargetUrl (#1565) - 開封後・保証期限だけの複数件はダッシュボードへ",
  () => {
    assert.strictEqual(
      buildNotificationTargetUrl({ itemIds: ["item-1", "item-2"], hasExpiringItems: false }),
      "/",
    );
  },
);
