import { beforeEach, describe, expect, mock, test } from "bun:test";

const events: string[] = [];
let uploadError: { message: string } | null = null;
let updateResult: { data: unknown; error: { message: string } | null } = {
  data: [{ id: "r1" }],
  error: null,
};

const uploadMock = mock((path: string, file: File, options: Record<string, unknown>) => {
  events.push(`upload:${path}:${file.type}:${String(options.upsert)}`);
  return Promise.resolve({ data: { path }, error: uploadError });
});
const removeMock = mock((paths: string[]) => {
  events.push(`remove:${paths.join(",")}`);
  return Promise.resolve({ data: [], error: null });
});

const buckets: string[] = [];
mock.module("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getUser: () => Promise.resolve({ data: { user: { id: "user-1" } }, error: null }),
    },
    storage: {
      from: (bucket: string) => {
        buckets.push(bucket);
        return { upload: uploadMock, remove: removeMock };
      },
    },
    from: (table: string) => {
      if (table === "household_members") {
        return {
          select: () => ({
            eq: () => ({
              single: () => Promise.resolve({ data: { household_id: "hh-1" }, error: null }),
            }),
          }),
        };
      }
      return {
        update: (patch: Record<string, unknown>) => {
          events.push(`update:${table}:${JSON.stringify(patch)}`);
          const result = updateResult;
          const eqResult = {
            select: () => Promise.resolve(result),
            then: (resolve: (v: typeof result) => void) => Promise.resolve(result).then(resolve),
          };
          return { eq: () => eqResult };
        },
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

const { deleteMenuRecipeImage, menuImageExtension, uploadMenuRecipeImage } =
  await import("@/hooks/useMenuRecipeImage");

const jpeg = () => new File(["x"], "photo.JPEG", { type: "image/jpeg" });

beforeEach(() => {
  events.length = 0;
  buckets.length = 0;
  uploadError = null;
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
  test("<household>/<recipe>.<ext> にアップロードしてから image_path を更新する", async () => {
    const path = await uploadMenuRecipeImage({ recipeId: "r1", file: jpeg(), oldImagePath: null });
    expect(path).toBe("hh-1/r1.jpg");
    expect(buckets.every((b) => b === "menu-images")).toBe(true);
    expect(events).toEqual([
      "upload:hh-1/r1.jpg:image/jpeg:true",
      'update:menu_recipes:{"image_path":"hh-1/r1.jpg"}',
    ]);
  });

  test("拡張子が変わったら更新後に旧画像を消す", async () => {
    await uploadMenuRecipeImage({ recipeId: "r1", file: jpeg(), oldImagePath: "hh-1/r1.webp" });
    expect(events.at(-1)).toBe("remove:hh-1/r1.webp");
  });

  test("DB 更新に失敗したら新しい画像を戻して throw", async () => {
    updateResult = { data: null, error: { message: "denied" } };
    await expect(
      uploadMenuRecipeImage({ recipeId: "r1", file: jpeg(), oldImagePath: "hh-1/r1.webp" }),
    ).rejects.toThrow("denied");
    expect(events.at(-1)).toBe("remove:hh-1/r1.jpg");
  });

  test("レシピが消えていた（0 行更新）ら新しい画像を戻して throw", async () => {
    updateResult = { data: [], error: null };
    await expect(
      uploadMenuRecipeImage({ recipeId: "r1", file: jpeg(), oldImagePath: null }),
    ).rejects.toThrow("Menu recipe not found");
    expect(events.at(-1)).toBe("remove:hh-1/r1.jpg");
  });

  test("同じパスへの差し替えで DB 更新に失敗しても、そのパスは消さない", async () => {
    updateResult = { data: null, error: { message: "denied" } };
    await expect(
      uploadMenuRecipeImage({ recipeId: "r1", file: jpeg(), oldImagePath: "hh-1/r1.jpg" }),
    ).rejects.toThrow("denied");
    expect(events.some((e) => e.startsWith("remove:"))).toBe(false);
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
  test("image_path を null にしてから Storage の画像を消す", async () => {
    await deleteMenuRecipeImage({ recipeId: "r1", imagePath: "hh-1/r1.webp" });
    expect(events).toEqual(['update:menu_recipes:{"image_path":null}', "remove:hh-1/r1.webp"]);
  });

  test("DB 更新に失敗したら画像は消さない", async () => {
    updateResult = { data: null, error: { message: "denied" } };
    await expect(
      deleteMenuRecipeImage({ recipeId: "r1", imagePath: "hh-1/r1.webp" }),
    ).rejects.toThrow("denied");
    expect(events.some((e) => e.startsWith("remove:"))).toBe(false);
  });
});
