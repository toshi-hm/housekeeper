import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";

import * as household from "@/lib/currentHousehold";
import * as compress from "@/lib/imageCompress";
import { supabase } from "@/lib/supabase";

import { saveWarrantyPhoto } from "./useWarrantyPhoto";

afterEach(() => mock.restore());

const setup = (failUpdate = false) => {
  const events: string[] = [];
  const remove = mock(async (paths: string[]) => {
    events.push(`remove:${paths[0]}`);
    return { error: null as Error | null };
  });
  const upload = mock(async (path: string) => {
    events.push(`upload:${path}`);
    return { error: null };
  });
  spyOn(compress, "compressImageForUpload").mockImplementation(async (file) => file);
  spyOn(household, "getCurrentHouseholdId").mockResolvedValue("household");
  spyOn(supabase.auth, "getUser").mockResolvedValue({
    data: { user: { id: "user" } },
    error: null,
  } as unknown as Awaited<ReturnType<typeof supabase.auth.getUser>>);
  spyOn(supabase.storage, "from").mockReturnValue({ upload, remove } as unknown as ReturnType<
    typeof supabase.storage.from
  >);
  const single = async () => {
    events.push("update");
    return failUpdate
      ? { data: null, error: new Error("DB failed") }
      : { data: { id: "item" }, error: null };
  };
  const query = { eq: () => query, is: () => query, select: () => ({ single }) };
  const update = mock(() => query);
  spyOn(supabase, "from").mockReturnValue({ update } as unknown as ReturnType<
    typeof supabase.from
  >);
  return { events, remove, upload, update };
};

describe("warranty photo persistence", () => {
  it("keeps a successful save successful when old object cleanup returns an error", async () => {
    const { remove } = setup();
    remove.mockResolvedValueOnce({ error: new Error("cleanup failed") });
    await expect(
      saveWarrantyPhoto({ itemId: "item", kind: "receipt", oldPath: "old", file: null }),
    ).resolves.toBeUndefined();
  });
  it("keeps a successful save successful when old object cleanup throws", async () => {
    const { remove } = setup();
    remove.mockRejectedValueOnce(new Error("cleanup failed"));
    await expect(
      saveWarrantyPhoto({ itemId: "item", kind: "receipt", oldPath: "old", file: null }),
    ).resolves.toBeUndefined();
  });
  it("preserves the DB error when rollback cleanup throws", async () => {
    const { remove } = setup(true);
    remove.mockRejectedValueOnce(new Error("rollback failed"));
    await expect(
      saveWarrantyPhoto({
        itemId: "item",
        kind: "receipt",
        oldPath: "old",
        file: new File(["photo"], "r.png", { type: "image/png" }),
      }),
    ).rejects.toThrow("DB failed");
  });
  it("uses a separate household object and updates the reference before cleaning up", async () => {
    const { events, upload, update } = setup();
    await saveWarrantyPhoto({
      itemId: "item",
      kind: "receipt",
      oldPath: "old",
      file: new File(["photo"], "r.png", { type: "image/png" }),
    });
    expect(upload.mock.calls[0]?.[0]).toMatch(/^household\/item\/receipt\/.+\.png$/);
    expect(update.mock.calls[0]?.[0]).toEqual({ receipt_path: upload.mock.calls[0]?.[0] });
    expect(events[1]).toBe("update");
    expect(events[2]).toBe("remove:old");
  });
  it("rolls back the new photo and preserves the old object when DB update fails", async () => {
    const { remove, upload } = setup(true);
    await expect(
      saveWarrantyPhoto({
        itemId: "item",
        kind: "warranty",
        oldPath: "old",
        file: new File(["photo"], "w.png", { type: "image/png" }),
      }),
    ).rejects.toThrow("DB failed");
    expect(remove).toHaveBeenCalledWith([upload.mock.calls[0]?.[0]]);
    expect(remove).not.toHaveBeenCalledWith(["old"]);
  });
  it("clears the reference before deletion and rejects non-images before upload", async () => {
    const { events, upload, update } = setup();
    await saveWarrantyPhoto({ itemId: "item", kind: "warranty", oldPath: "old", file: null });
    expect(update.mock.calls[0]?.[0]).toEqual({ warranty_path: null });
    expect(events).toEqual(["update", "remove:old"]);
    await expect(
      saveWarrantyPhoto({
        itemId: "item",
        kind: "receipt",
        file: new File(["pdf"], "r.pdf", { type: "application/pdf" }),
      }),
    ).rejects.toThrow("Invalid image");
    expect(upload).not.toHaveBeenCalled();
  });
});
