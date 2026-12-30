import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { OfflineError, requireOnline } from "@/lib/requireOnline";
import { supabase } from "@/lib/supabase";
import { fetchAllPages } from "@/lib/supabasePagination";
import { useToast } from "@/lib/toast-context";
import {
  type Category,
  DEFAULT_ITEM_TYPE,
  freezingDurationSchema,
  type ItemType,
  type StorageLocation,
} from "@/types/item";

const CATEGORIES_KEY = ["categories"] as const;
const LOCATIONS_KEY = ["locations"] as const;
/** items配下のキーにしておくと、アイテムのCRUD側で行われる
 *  `invalidateQueries({ queryKey: ["items"] })` がprefix一致で自動的に
 *  この使用件数キャッシュも無効化してくれる（#863）。 */
const CATEGORY_USAGE_COUNTS_KEY = ["items", "category-usage-counts"] as const;
const LOCATION_USAGE_COUNTS_KEY = ["items", "location-usage-counts"] as const;

const MAX_NAME_LENGTH = 40;

export class DuplicateNameError extends Error {
  constructor() {
    super("Duplicate name");
    this.name = "DuplicateNameError";
  }
}

export class InvalidNameLengthError extends Error {
  constructor() {
    super("Name exceeds maximum length");
    this.name = "InvalidNameLengthError";
  }
}

/** Raised when the atomic `delete_*_if_unused` RPC finds the category/location
 *  still referenced by an item at delete time (see #491) — including items
 *  assigned concurrently by another device after any earlier usage check. */
export class CategoryInUseError extends Error {
  constructor() {
    super("Category is in use");
    this.name = "CategoryInUseError";
  }
}

export class LocationInUseError extends Error {
  constructor() {
    super("Storage location is in use");
    this.name = "LocationInUseError";
  }
}

const CATEGORY_IN_USE_ERRCODE = "HK001";
const LOCATION_IN_USE_ERRCODE = "HK002";

const validateNameLength = (name: string): void => {
  if (name.length < 1 || name.length > MAX_NAME_LENGTH) throw new InvalidNameLengthError();
};

// --- Categories ---

/**
 * 新しいカテゴリの `sort_order`。並べ替え済みなら末尾にする（#1566）。並べ替えていない
 * （全カテゴリが 0）間は 0 のままにして、名前順の表示を保つ。
 */
const nextCategorySortOrder = async (): Promise<number> => {
  const { data, error } = await supabase
    .from("categories")
    .select("sort_order")
    .order("sort_order", { ascending: false })
    .limit(1);
  if (error) throw error;
  const highest = data?.[0]?.sort_order ?? 0;
  return highest > 0 ? highest + 1 : 0;
};

const fetchCategories = async (): Promise<Category[]> => {
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw new Error("Not authenticated");

  const { data, error } = await supabase
    .from("categories")
    .select("*")
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true });
  if (error) throw error;
  return (data ?? []) as Category[];
};

export const createCategory = async (
  name: string,
  color?: string | null,
  icon?: string | null,
  daysUseAfterOpening?: number | null,
  kind?: ItemType,
  freezing?: Pick<Category, "freeze_days" | "thaw_days">,
): Promise<Category> => {
  requireOnline();
  validateNameLength(name);
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw new Error("Not authenticated");
  const { data, error } = await supabase
    .from("categories")
    .insert({
      name,
      color: color ?? null,
      icon: icon ?? null,
      days_use_after_opening: daysUseAfterOpening ?? null,
      freeze_days:
        freezing?.freeze_days === undefined
          ? undefined
          : freezingDurationSchema.parse(freezing.freeze_days),
      thaw_days:
        freezing?.thaw_days === undefined
          ? undefined
          : freezingDurationSchema.parse(freezing.thaw_days),
      kind: kind ?? DEFAULT_ITEM_TYPE,
      sort_order: await nextCategorySortOrder(),
      user_id: userData.user.id,
    })
    .select()
    .single();
  if (error) {
    if (error.code === "23505") throw new DuplicateNameError();
    throw error;
  }
  return data as Category;
};

export const updateCategory = async (
  id: string,
  name: string,
  color?: string | null,
  icon?: string | null,
  daysUseAfterOpening?: number | null,
  kind?: ItemType,
  freezing?: Pick<Category, "freeze_days" | "thaw_days">,
): Promise<Category> => {
  requireOnline();
  validateNameLength(name);
  const { data, error } = await supabase
    .from("categories")
    .update({
      name,
      color: color ?? null,
      icon: icon ?? null,
      days_use_after_opening: daysUseAfterOpening ?? null,
      freeze_days:
        freezing?.freeze_days === undefined
          ? undefined
          : freezingDurationSchema.parse(freezing.freeze_days),
      thaw_days:
        freezing?.thaw_days === undefined
          ? undefined
          : freezingDurationSchema.parse(freezing.thaw_days),
      kind: kind ?? DEFAULT_ITEM_TYPE,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .select()
    .single();
  if (error) {
    if (error.code === "23505") throw new DuplicateNameError();
    throw error;
  }
  return data as Category;
};

/** Deletes a category only if no active item still references it, checked
 *  atomically inside the `delete_category_if_unused` DB function (#491) —
 *  this re-check happens immediately before the DELETE within a single
 *  statement, closing the race window that an earlier client-side
 *  `checkCategoryUsage` call cannot. */
export const deleteCategory = async (id: string): Promise<void> => {
  requireOnline();
  const { error } = await supabase.rpc("delete_category_if_unused", { p_id: id });
  if (error) {
    if (error.code === CATEGORY_IN_USE_ERRCODE) throw new CategoryInUseError();
    throw error;
  }
};

export const checkCategoryUsage = async (id: string): Promise<number> => {
  const { count, error } = await supabase
    .from("items")
    .select("id", { count: "exact", head: true })
    .eq("category_id", id)
    .is("deleted_at", null);
  if (error) throw error;
  return count ?? 0;
};

/** カテゴリの種別（kind）を切り替えたときに、実効種別（`resolveItemType`）が
 *  変わる可能性のある在庫件数を数える（#1036）。`items.item_type` に個別の
 *  上書きが入っているアイテムはカテゴリの kind を変えても解決結果が変わらない
 *  ため対象外とし、`item_type is null`（カテゴリ既定に追従中）のものだけを数える。 */
export const checkCategoryTypeImpact = async (categoryId: string): Promise<number> => {
  const { count, error } = await supabase
    .from("items")
    .select("id", { count: "exact", head: true })
    .eq("category_id", categoryId)
    .is("item_type", null)
    .is("deleted_at", null);
  if (error) throw error;
  return count ?? 0;
};

/** カテゴリごとの使用中アイテム数を一括取得する（#863）。一覧表示時に削除可否の
 *  目安をバッジ表示するための事前チェックで、N+1を避けるため単一クエリで
 *  取得したアイテムの `category_id` をクライアント側で集計する。あくまで
 *  UI上のヒントであり、削除実行時は `checkCategoryUsage`（クリック時の
 *  レースコンディション対策込みの正式チェック）を引き続き使用する。 */
export const fetchCategoryUsageCounts = async (): Promise<Record<string, number>> => {
  // #1312: 1000 行上限で打ち切られないよう、安定ソートでページングする。
  const rows = await fetchAllPages(async (from, to) => {
    const { data, error } = await supabase
      .from("items")
      .select("category_id")
      .not("category_id", "is", null)
      .is("deleted_at", null)
      .order("id", { ascending: true })
      .range(from, to);
    if (error) throw error;
    return (data ?? []) as { category_id: string | null }[];
  });
  const counts: Record<string, number> = {};
  for (const row of rows) {
    if (!row.category_id) continue;
    counts[row.category_id] = (counts[row.category_id] ?? 0) + 1;
  }
  return counts;
};

export const useCategoryUsageCounts = () =>
  useQuery({
    queryKey: CATEGORY_USAGE_COUNTS_KEY,
    queryFn: fetchCategoryUsageCounts,
    staleTime: 30_000,
  });

export const useCategories = () =>
  useQuery({
    queryKey: CATEGORIES_KEY,
    queryFn: fetchCategories,
    staleTime: 5 * 60_000,
  });

export const useCreateCategory = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation("common");
  return useMutation({
    mutationFn: ({
      name,
      color,
      icon,
      daysUseAfterOpening,
      kind,
      freezing,
    }: {
      name: string;
      color?: string | null;
      icon?: string | null;
      daysUseAfterOpening?: number | null;
      kind?: ItemType;
      freezing?: Pick<Category, "freeze_days" | "thaw_days">;
    }) => createCategory(name, color, icon, daysUseAfterOpening, kind, freezing),
    onSuccess: (category) => {
      qc.setQueryData<Category[]>(CATEGORIES_KEY, (old) => {
        if (!old) return [category];
        if (old.some((c) => c.id === category.id)) return old;
        // fetchCategories と同じ並び順（sort_order 昇順 → name 昇順）を保つ
        return [...old, category].sort(
          (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name),
        );
      });
    },
    onError: (error) => {
      if (error instanceof OfflineError) toast(t("offlineError"), "error");
      else if (error instanceof DuplicateNameError)
        toast(t("settings:duplicateCategoryName"), "error");
      else if (error instanceof InvalidNameLengthError) toast(t("settings:nameTooLong"), "error");
      else toast(t("unknownError"), "error");
    },
  });
};

export const useUpdateCategory = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation("common");
  return useMutation({
    mutationFn: ({
      id,
      name,
      color,
      icon,
      daysUseAfterOpening,
      kind,
      freezing,
    }: {
      id: string;
      name: string;
      color?: string | null;
      icon?: string | null;
      daysUseAfterOpening?: number | null;
      kind?: ItemType;
      freezing?: Pick<Category, "freeze_days" | "thaw_days">;
    }) => updateCategory(id, name, color, icon, daysUseAfterOpening, kind, freezing),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: CATEGORIES_KEY });
    },
    onError: (error) => {
      if (error instanceof OfflineError) toast(t("offlineError"), "error");
      else if (error instanceof DuplicateNameError)
        toast(t("settings:duplicateCategoryName"), "error");
      else if (error instanceof InvalidNameLengthError) toast(t("settings:nameTooLong"), "error");
      else toast(t("unknownError"), "error");
    },
  });
};

export const useDeleteCategory = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation("common");
  return useMutation({
    mutationFn: deleteCategory,
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: CATEGORIES_KEY }),
        qc.invalidateQueries({ queryKey: ["items"] }),
      ]);
    },
    onError: (error) => {
      if (error instanceof OfflineError) toast(t("offlineError"), "error");
      else if (error instanceof CategoryInUseError) toast(t("settings:categoryInUse"), "error");
      else toast(t("unknownError"), "error");
    },
  });
};

/**
 * カテゴリの表示順を一括更新する（#1008）。`orderedIds` の並び順どおりに
 * `sort_order` を 0 始まりの連番で振り直す。1回のユーザー操作（1つ上/下へ移動）
 * につき全件を書き直す単純な実装だが、カテゴリ件数はユーザーごとに高々
 * 数十件程度のマスタデータを household RLS の範囲で更新する。
 */
export const reorderCategories = async (orderedIds: string[]): Promise<void> => {
  requireOnline();
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw new Error("Not authenticated");
  const results = await Promise.all(
    orderedIds.map((id, index) =>
      supabase
        .from("categories")
        .update({ sort_order: index, updated_at: new Date().toISOString() })
        .eq("id", id),
    ),
  );
  for (const { error } of results) {
    if (error) throw error;
  }
};

export const useReorderCategories = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation("common");
  return useMutation({
    mutationFn: reorderCategories,
    onMutate: async (orderedIds: string[]) => {
      await qc.cancelQueries({ queryKey: CATEGORIES_KEY });
      const previous = qc.getQueryData<Category[]>(CATEGORIES_KEY);
      qc.setQueryData<Category[]>(CATEGORIES_KEY, (old) => {
        if (!old) return old;
        const byId = new Map(old.map((c) => [c.id, c]));
        const reordered = orderedIds.flatMap((id, index) => {
          const category = byId.get(id);
          return category ? [{ ...category, sort_order: index }] : [];
        });
        // orderedIds に含まれない行があれば末尾に元の順序で残す（防御的）
        const reorderedIds = new Set(orderedIds);
        const rest = old.filter((c) => !reorderedIds.has(c.id));
        return [...reordered, ...rest];
      });
      return { previous };
    },
    onError: (error, _orderedIds, context) => {
      if (context?.previous) qc.setQueryData(CATEGORIES_KEY, context.previous);
      if (error instanceof OfflineError) toast(t("offlineError"), "error");
      else toast(t("unknownError"), "error");
    },
    onSettled: async () => {
      await qc.invalidateQueries({ queryKey: CATEGORIES_KEY });
    },
  });
};

// --- Storage Locations ---

const fetchStorageLocations = async (): Promise<StorageLocation[]> => {
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw new Error("Not authenticated");

  const { data, error } = await supabase
    .from("storage_locations")
    .select("*")
    .order("name", { ascending: true });
  if (error) throw error;
  return (data ?? []) as StorageLocation[];
};

export const createStorageLocation = async (
  name: string,
  icon?: string | null,
): Promise<StorageLocation> => {
  requireOnline();
  validateNameLength(name);
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw new Error("Not authenticated");
  const { data, error } = await supabase
    .from("storage_locations")
    .insert({ name, icon: icon ?? null, user_id: userData.user.id })
    .select()
    .single();
  if (error) {
    if (error.code === "23505") throw new DuplicateNameError();
    throw error;
  }
  return data as StorageLocation;
};

export const updateStorageLocation = async (
  id: string,
  name: string,
  icon?: string | null,
): Promise<StorageLocation> => {
  requireOnline();
  validateNameLength(name);
  const { data, error } = await supabase
    .from("storage_locations")
    .update({ name, icon: icon ?? null, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select()
    .single();
  if (error) {
    if (error.code === "23505") throw new DuplicateNameError();
    throw error;
  }
  return data as StorageLocation;
};

/** Deletes a storage location only if no active item still references it,
 *  checked atomically inside the `delete_storage_location_if_unused` DB
 *  function (#491) — see deleteCategory for the rationale. */
export const deleteStorageLocation = async (id: string): Promise<void> => {
  requireOnline();
  const { error } = await supabase.rpc("delete_storage_location_if_unused", { p_id: id });
  if (error) {
    if (error.code === LOCATION_IN_USE_ERRCODE) throw new LocationInUseError();
    throw error;
  }
};

export const checkLocationUsage = async (id: string): Promise<number> => {
  const { count, error } = await supabase
    .from("items")
    .select("id", { count: "exact", head: true })
    .eq("storage_location_id", id)
    .is("deleted_at", null);
  if (error) throw error;
  return count ?? 0;
};

/** 保管場所ごとの使用中アイテム数を一括取得する（#863）。詳細は
 *  `fetchCategoryUsageCounts` のコメントを参照。 */
export const fetchLocationUsageCounts = async (): Promise<Record<string, number>> => {
  // #1312: 1000 行上限で打ち切られないよう、安定ソートでページングする。
  const rows = await fetchAllPages(async (from, to) => {
    const { data, error } = await supabase
      .from("items")
      .select("storage_location_id")
      .not("storage_location_id", "is", null)
      .is("deleted_at", null)
      .order("id", { ascending: true })
      .range(from, to);
    if (error) throw error;
    return (data ?? []) as { storage_location_id: string | null }[];
  });
  const counts: Record<string, number> = {};
  for (const row of rows) {
    if (!row.storage_location_id) continue;
    counts[row.storage_location_id] = (counts[row.storage_location_id] ?? 0) + 1;
  }
  return counts;
};

export const useStorageLocationUsageCounts = () =>
  useQuery({
    queryKey: LOCATION_USAGE_COUNTS_KEY,
    queryFn: fetchLocationUsageCounts,
    staleTime: 30_000,
  });

export const useStorageLocations = () =>
  useQuery({
    queryKey: LOCATIONS_KEY,
    queryFn: fetchStorageLocations,
    staleTime: 5 * 60_000,
  });

export const useCreateStorageLocation = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation("common");
  return useMutation({
    mutationFn: ({ name, icon }: { name: string; icon?: string | null }) =>
      createStorageLocation(name, icon),
    onSuccess: (location) => {
      qc.setQueryData<StorageLocation[]>(LOCATIONS_KEY, (old) => {
        if (!old) return [location];
        if (old.some((l) => l.id === location.id)) return old;
        return [...old, location].sort((a, b) => a.name.localeCompare(b.name));
      });
    },
    onError: (error) => {
      if (error instanceof OfflineError) toast(t("offlineError"), "error");
      else if (error instanceof DuplicateNameError)
        toast(t("settings:duplicateLocationName"), "error");
      else if (error instanceof InvalidNameLengthError) toast(t("settings:nameTooLong"), "error");
      else toast(t("unknownError"), "error");
    },
  });
};

export const useUpdateStorageLocation = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation("common");
  return useMutation({
    mutationFn: ({ id, name, icon }: { id: string; name: string; icon?: string | null }) =>
      updateStorageLocation(id, name, icon),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: LOCATIONS_KEY });
    },
    onError: (error) => {
      if (error instanceof OfflineError) toast(t("offlineError"), "error");
      else if (error instanceof DuplicateNameError)
        toast(t("settings:duplicateLocationName"), "error");
      else if (error instanceof InvalidNameLengthError) toast(t("settings:nameTooLong"), "error");
      else toast(t("unknownError"), "error");
    },
  });
};

export const useDeleteStorageLocation = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation("common");
  return useMutation({
    mutationFn: deleteStorageLocation,
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: LOCATIONS_KEY }),
        qc.invalidateQueries({ queryKey: ["items"] }),
        // 間取りのマーカー/配置は保管場所削除でDB側が cascade 削除される。
        // キャッシュを残すと削除済み保管場所のマーカーが最大 staleTime の間残る (#1227)
        qc.invalidateQueries({ queryKey: ["floor-plan-storage-location-markers"] }),
        qc.invalidateQueries({ queryKey: ["floor-plan-placements"] }),
      ]);
    },
    onError: (error) => {
      if (error instanceof OfflineError) toast(t("offlineError"), "error");
      else if (error instanceof LocationInUseError) toast(t("settings:locationInUse"), "error");
      else toast(t("unknownError"), "error");
    },
  });
};
