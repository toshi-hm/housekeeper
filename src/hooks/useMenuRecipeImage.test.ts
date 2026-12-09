import { beforeEach, describe, expect, mock, test } from "bun:test";

const events: string[] = [];
let uploadError: { message: string } | null = null;
let recipeResult: { data: unknown; error: { message: string } | null } = {
  data: { household_id: "hh-1" },
  error: null,
};
let updateResult: { data: unknown; error: { message: string } | null } = {
  data: [{ id: "r1" }],
  error: null,
};

const uploadMock = mock((path: string, file: File, options: Record<string, unknown>) => {
  events.push(`upload:${path}:${file.type}:upsert=${String(options.upsert)}`);
  return Promise.resolve({ data: { path }, error: uploadError });
});
const removeMock = mock((paths: string[]) => {
  events.push(`remove:${paths.join(",")}`);
  return Promise.resolve({ data: [], error: null });
});

const buckets: string[] = [];

/** update(...).eq/is(...).select() のチェーン。条件を events に残す */
const updateChain = (patch: Record<string, unknown>) => {
  const filters: string[] = [];
  const chain = {
    eq: (column: string, value: unknown) => {
      filters.push(`${column}=${String(value)}`);
      return chain;
    },
    is: (column: string, value: unknown) => {
      filters.push(`${column} is ${String(value)}`);
      return chain;
    },
    select: () => {
      events.push(`update:${JSON.stringify(patch)}:${filters.join("&")}`);
      return Promise.resolve(updateResult);
    },
  };
  return chain;
};

mock.module("@/lib/supabase", () => ({
  supabase: {
    storage: {
      from: (bucket: string) => {
        buckets.push(bucket);
        return { upload: uploadMock, remove: removeMock };
      },
    },
    from: (table: string) => {
      if (table !== "menu_recipes") throw new Error(`unexpected table ${table}`);
      return {
        select: () => ({
          eq: () => ({ maybeSingle: () => Promise.resolve(recipeResult) }),
        }),
        update: updateChain,
      };
    },
  },
}));

let isOnline = true;
class TestOfflineError extends Error {}
mock.module("@/lib/requireOnline", () => ({
  OfflineError: TestOfflineError,
  ConcurrentUpdateError: class ConcurrentUpdateError extends Error {},
  FloorPlanConflictError: class FloorPlanConflictError extends Error {},
  requireOnline: () => {
    if (!isOnline) throw new TestOfflineError("offline");
  },
}));

const {
  deleteMenuRecipeImage,
  MenuRecipeImageConflictError,
  menuImageExtension,
  uploadMenuRecipeImage,
} = await import("@/hooks/useMenuRecipeImage");

const jpeg = () => new File(["x"], "photo.JPEG", { type: "image/jpeg" });
const NEW_PATH = /^hh-1\/r1\/[0-9a-f-]{36}\.jpg$/;

const uploadedPath = (): string => {
  const entry = events.find((e) => e.startsWith("upload:"));
  return entry?.split(":")[1] ?? "";
};

beforeEach(() => {
  events.length = 0;
  buckets.length = 0;
  uploadError = null;
  recipeResult = { data: { household_id: "hh-1" }, error: null };
  updateResult = { data: [{ id: "r1" }], error: null };
  isOnline = true;
});

describe("menuImageExtension", () => {
  test("MIME から check 制約に合う拡張子を決める", () => {
    expect(menuImageExtension("image/webp")).toBe("webp");
    expect(menuImageExtension("image/png")).toBe("png");
    expect(menuImageExtension("image/jpeg")).toBe("jpg");
    expect(menuImageExtension("image/heic")).toBe("jpg");
  });
});

describe("uploadMenuRecipeImage", () => {
  test("レシピの household 配下の新しいキーに上書きなしでアップロードし、image_path が null のままなら更新する", async () => {
    const path = await uploadMenuRecipeImage({ recipeId: "r1", file: jpeg(), oldImagePath: null });
    expect(path).toMatch(NEW_PATH);
    expect(buckets.every((b) => b === "menu-images")).toBe(true);
    expect(events).toEqual([
      `upload:${path}:image/jpeg:upsert=false`,
      `update:{"image_path":"${path}"}:id=r1&image_path is null`,
    ]);
  });

  test("差し替えは旧パスのままなら更新し、成功後に旧画像を消す", async () => {
    const path = await uploadMenuRecipeImage({
      recipeId: "r1",
      file: jpeg(),
      oldImagePath: "hh-1/r1/old.webp",
    });
    expect(events.slice(1)).toEqual([
      `update:{"image_path":"${path}"}:id=r1&image_path=hh-1/r1/old.webp`,
      "remove:hh-1/r1/old.webp",
    ]);
  });

  test("毎回違うキーになる（古い signed URL のキャッシュを使わない）", async () => {
    const a = await uploadMenuRecipeImage({ recipeId: "r1", file: jpeg(), oldImagePath: null });
    const b = await uploadMenuRecipeImage({ recipeId: "r1", file: jpeg(), oldImagePath: a });
    expect(a).not.toBe(b);
  });

  test("DB 更新に失敗したら新しい画像を消して throw（旧画像は残す）", async () => {
    updateResult = { data: null, error: { message: "denied" } };
    await expect(
      uploadMenuRecipeImage({ recipeId: "r1", file: jpeg(), oldImagePath: "hh-1/r1/old.webp" }),
    ).rejects.toThrow("denied");
    expect(events.at(-1)).toBe(`remove:${uploadedPath()}`);
    expect(events).not.toContain("remove:hh-1/r1/old.webp");
  });

  test("0 行更新（ほかで変更された / レシピが消えた）なら新しい画像を消して競合エラー", async () => {
    updateResult = { data: [], error: null };
    await expect(
      uploadMenuRecipeImage({ recipeId: "r1", file: jpeg(), oldImagePath: "hh-1/r1/old.webp" }),
    ).rejects.toBeInstanceOf(MenuRecipeImageConflictError);
    expect(events.at(-1)).toBe(`remove:${uploadedPath()}`);
    expect(events).not.toContain("remove:hh-1/r1/old.webp");
  });

  test("レシピが見つからなければアップロードせずに競合エラー", async () => {
    recipeResult = { data: null, error: null };
    await expect(
      uploadMenuRecipeImage({ recipeId: "r1", file: jpeg(), oldImagePath: null }),
    ).rejects.toBeInstanceOf(MenuRecipeImageConflictError);
    expect(events).toEqual([]);
  });

  test("アップロードに失敗したら DB は更新しない", async () => {
    uploadError = { message: "too large" };
    await expect(
      uploadMenuRecipeImage({ recipeId: "r1", file: jpeg(), oldImagePath: null }),
    ).rejects.toThrow("too large");
    expect(events.some((e) => e.startsWith("update:"))).toBe(false);
  });

  test("オフラインなら何もせず throw", async () => {
    isOnline = false;
    await expect(
      uploadMenuRecipeImage({ recipeId: "r1", file: jpeg(), oldImagePath: null }),
    ).rejects.toThrow("offline");
    expect(events).toEqual([]);
  });
});

describe("deleteMenuRecipeImage", () => {
  test("image_path がそのパスのままなら null にしてから Storage の画像を消す", async () => {
    await deleteMenuRecipeImage({ recipeId: "r1", imagePath: "hh-1/r1/a.webp" });
    expect(events).toEqual([
      'update:{"image_path":null}:id=r1&image_path=hh-1/r1/a.webp',
      "remove:hh-1/r1/a.webp",
    ]);
  });

  test("0 行更新（ほかで差し替え済み）なら何も消さずに競合エラー", async () => {
    updateResult = { data: [], error: null };
    await expect(
      deleteMenuRecipeImage({ recipeId: "r1", imagePath: "hh-1/r1/a.webp" }),
    ).rejects.toBeInstanceOf(MenuRecipeImageConflictError);
    expect(events.some((e) => e.startsWith("remove:"))).toBe(false);
  });

  test("DB 更新に失敗したら画像は消さない", async () => {
    updateResult = { data: null, error: { message: "denied" } };
    await expect(
      deleteMenuRecipeImage({ recipeId: "r1", imagePath: "hh-1/r1/a.webp" }),
    ).rejects.toThrow("denied");
    expect(events.some((e) => e.startsWith("remove:"))).toBe(false);
  });
});
