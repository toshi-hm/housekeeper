import assert from "node:assert/strict";
import { cleanupOrphanMenuImages, type OrphanMenuImageStore } from "./cleanup.ts";

/** listOrphans が呼ばれるたびに、まだ消していないものを先頭から返す擬似ストア */
const makeStore = (initial: string[], failRemove = false, undeletable = new Set<string>()) => {
  const remaining = [...initial];
  const removedCalls: string[][] = [];
  const store: OrphanMenuImageStore = {
    listOrphans(limit) {
      return Promise.resolve(remaining.slice(0, limit));
    },
    remove(paths) {
      if (failRemove) return Promise.reject(new Error("storage down"));
      removedCalls.push(paths);
      const deleted = paths.filter((p) => !undeletable.has(p));
      for (const p of deleted) remaining.splice(remaining.indexOf(p), 1);
      return Promise.resolve(deleted);
    },
  };
  return { store, removedCalls, remaining };
};

Deno.test("cleanupOrphanMenuImages - nothing to remove", async () => {
  const { store, removedCalls } = makeStore([]);
  const result = await cleanupOrphanMenuImages(store);
  assert.deepStrictEqual(result, { removed: 0, batches: 0, truncated: false });
  assert.strictEqual(removedCalls.length, 0);
});

Deno.test("cleanupOrphanMenuImages - removes in batches until a short batch", async () => {
  const paths = Array.from({ length: 5 }, (_, i) => `hh/r${i}/x.webp`);
  const { store, removedCalls, remaining } = makeStore(paths);
  const result = await cleanupOrphanMenuImages(store, { batchSize: 2 });
  assert.deepStrictEqual(result, { removed: 5, batches: 3, truncated: false });
  assert.deepStrictEqual(removedCalls, [paths.slice(0, 2), paths.slice(2, 4), paths.slice(4)]);
  assert.strictEqual(remaining.length, 0);
});

Deno.test("cleanupOrphanMenuImages - stops at maxBatches and reports truncated", async () => {
  const paths = Array.from({ length: 10 }, (_, i) => `hh/r${i}/x.webp`);
  const { store, remaining } = makeStore(paths);
  const result = await cleanupOrphanMenuImages(store, { batchSize: 2, maxBatches: 2 });
  assert.deepStrictEqual(result, { removed: 4, batches: 2, truncated: true });
  assert.strictEqual(remaining.length, 6);
});

Deno.test(
  "cleanupOrphanMenuImages - counts only actually deleted objects and stops when nothing is deleted",
  async () => {
    const paths = ["hh/r1/a.webp", "hh/r2/b.webp"];
    const { store, removedCalls } = makeStore(paths, false, new Set(paths));
    const result = await cleanupOrphanMenuImages(store, { batchSize: 2 });
    assert.deepStrictEqual(result, { removed: 0, batches: 1, truncated: true });
    assert.strictEqual(removedCalls.length, 1);
  },
);

Deno.test("cleanupOrphanMenuImages - partial deletes keep going", async () => {
  const paths = ["hh/r1/a.webp", "hh/r2/b.webp", "hh/r3/c.webp"];
  const { store } = makeStore(paths, false, new Set(["hh/r1/a.webp"]));
  const result = await cleanupOrphanMenuImages(store, { batchSize: 2, maxBatches: 3 });
  // 1 回目: a(消せない), b → b だけ消える。2 回目: a, c → c が消える。3 回目: a のみ（短いバッチ）→ 0 件で打ち切り
  assert.deepStrictEqual(result, { removed: 2, batches: 3, truncated: true });
});

Deno.test("cleanupOrphanMenuImages - propagates storage errors", async () => {
  const { store } = makeStore(["hh/r1/x.webp"], true);
  await assert.rejects(() => cleanupOrphanMenuImages(store), /storage down/);
});
