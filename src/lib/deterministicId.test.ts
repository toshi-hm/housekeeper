import { describe, expect, test } from "bun:test";

import { purchaseItemIdFor, purchaseLotIdFor, uuidV5 } from "@/lib/deterministicId";

const DNS_NAMESPACE = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";

describe("uuidV5", () => {
  test("RFC の既知の値と一致する", async () => {
    // Python: uuid.uuid5(uuid.NAMESPACE_DNS, "www.example.com")
    expect(await uuidV5("www.example.com", DNS_NAMESPACE)).toBe(
      "2ed6657d-e927-568b-95e1-2665a8aea6a2",
    );
  });

  test("不正な名前空間は拒否する", async () => {
    await expect(uuidV5("x", "not-a-uuid")).rejects.toThrow();
  });
});

describe("purchaseItemIdFor", () => {
  test("同じ買い物行からは同じ ID、別の行からは別の ID になる", async () => {
    const a1 = await purchaseItemIdFor("shopping-1");
    const a2 = await purchaseItemIdFor("shopping-1");
    const b = await purchaseItemIdFor("shopping-2");
    expect(a1).toBe(a2);
    expect(a1).not.toBe(b);
    expect(a1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe("purchaseLotIdFor (#1404)", () => {
  test("同じ買い物行・同じアイテムからは同じ ID になる", async () => {
    expect(await purchaseLotIdFor("shopping-1", "item-1")).toBe(
      await purchaseLotIdFor("shopping-1", "item-1"),
    );
  });

  test("買い物行かアイテムが違えば別の ID になり、アイテム ID とも重ならない", async () => {
    const base = await purchaseLotIdFor("shopping-1", "item-1");
    expect(await purchaseLotIdFor("shopping-2", "item-1")).not.toBe(base);
    expect(await purchaseLotIdFor("shopping-1", "item-2")).not.toBe(base);
    expect(base).not.toBe(await purchaseItemIdFor("shopping-1"));
  });
});
