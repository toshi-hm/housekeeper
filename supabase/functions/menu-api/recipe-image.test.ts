import assert from "node:assert/strict";

import type { MenuApiDb } from "./db.ts";
import { deleteRecipeImage } from "./recipe-image.ts";

Deno.test(
  "deleteRecipeImage - treats a concurrent delete as success (deleted: false)",
  async () => {
    let reads = 0;
    const removed: string[][] = [];
    const db: Pick<
      MenuApiDb,
      "getRecipeImagePath" | "uploadRecipeImage" | "updateRecipeImagePath" | "removeRecipeImages"
    > = {
      // 1 回目は画像あり、更新の直前に別の操作が消した
      getRecipeImagePath: () => Promise.resolve({ imagePath: reads++ === 0 ? "hh/r/a.png" : null }),
      uploadRecipeImage: () => Promise.resolve(),
      updateRecipeImagePath: () => Promise.resolve(false),
      removeRecipeImages: (paths) => {
        removed.push([...paths]);
        return Promise.resolve();
      },
    };
    assert.deepStrictEqual(await deleteRecipeImage(db, "hh", "r"), {
      status: "ok",
      deleted: false,
    });
    assert.deepStrictEqual(removed, []);
  },
);
