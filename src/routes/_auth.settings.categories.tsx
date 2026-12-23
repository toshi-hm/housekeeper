import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ChevronDown, ChevronUp, Pencil, Plus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ColorDot } from "@/components/atoms/ColorDot";
import { ColorPicker } from "@/components/atoms/ColorPicker";
import { IconPicker } from "@/components/atoms/IconPicker";
import { ItemTypeSelect } from "@/components/atoms/ItemTypeSelect";
import { MasterDataIcon } from "@/components/atoms/MasterDataIcon";
import { Spinner } from "@/components/atoms/Spinner";
import { UsageCountBadge } from "@/components/atoms/UsageCountBadge";
import { ConfirmDialog } from "@/components/molecules/ConfirmDialog";
import { FreezingDurationFields } from "@/components/molecules/FreezingDurationFields";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  checkCategoryTypeImpact,
  checkCategoryUsage,
  useCategories,
  useCategoryUsageCounts,
  useCreateCategory,
  useDeleteCategory,
  useReorderCategories,
  useUpdateCategory,
} from "@/hooks/useMasterData";
import { itemTypeLabelKey } from "@/lib/itemType";
import { useToast } from "@/lib/toast-context";
import { areFreezingDurationsValid, DEFAULT_ITEM_TYPE, type ItemType } from "@/types/item";

const DEFAULT_COLOR = "#6b7280";

export const CategoriesPage = () => {
  const { t } = useTranslation("settings");
  const { t: tc } = useTranslation("common");
  const { t: ti } = useTranslation("items");
  const navigate = useNavigate();
  const { data: categories = [], isLoading, isError, refetch } = useCategories();
  /** #863: 一覧表示の時点で使用中件数を取得し、削除ボタンの事前ヒントに使う。
   *  あくまでUI表示用の目安で、実際の削除可否は handleDeleteClick 内の
   *  checkCategoryUsage（クリック時のレースコンディション対策込みチェック）
   *  で改めて判定する。 */
  const { data: usageCounts = {} } = useCategoryUsageCounts();
  const createCategory = useCreateCategory();
  const updateCategory = useUpdateCategory();
  const deleteCategory = useDeleteCategory();
  const reorderCategories = useReorderCategories();
  const { toast } = useToast();

  const [newFreezing, setNewFreezing] = useState({ freezeDays: "30", thawDays: "2" });
  const [editFreezing, setEditFreezing] = useState({ freezeDays: "30", thawDays: "2" });
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState<string | null>(null);
  const [newIcon, setNewIcon] = useState<string | null>(null);
  const [newDaysUseAfterOpening, setNewDaysUseAfterOpening] = useState<number | null>(null);
  const [newDaysError, setNewDaysError] = useState("");
  const [newKind, setNewKind] = useState<ItemType>(DEFAULT_ITEM_TYPE);
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editColor, setEditColor] = useState<string | null>(null);
  const [editIcon, setEditIcon] = useState<string | null>(null);
  const [editDaysUseAfterOpening, setEditDaysUseAfterOpening] = useState<number | null>(null);
  const [editDaysError, setEditDaysError] = useState("");
  const [editKind, setEditKind] = useState<ItemType>(DEFAULT_ITEM_TYPE);
  const [editOriginalKind, setEditOriginalKind] = useState<ItemType>(DEFAULT_ITEM_TYPE);
  const [editKindImpactCount, setEditKindImpactCount] = useState<number | null>(null);
  const [editKindImpactLoading, setEditKindImpactLoading] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  /** 影響件数プレビューの直近リクエストを識別する連番。編集対象や選択値が
   *  素早く切り替わったときに、後発のクリックより先に古いリクエストの結果が
   *  返ってきても上書きしないためのガード（#1036）。 */
  const editKindImpactRequestRef = useRef(0);

  const resetEditKindImpact = () => {
    editKindImpactRequestRef.current += 1;
    setEditKindImpactCount(null);
    setEditKindImpactLoading(false);
  };

  /** #1036: 編集中カテゴリの種別を切り替えたとき、カテゴリ既定に追従している
   *  （item_type が未設定の）在庫が何件影響を受けるかをプレビュー表示する。
   *  種別を元に戻した場合はプレビューを消す。 */
  const handleEditKindChange = (id: string, originalKind: ItemType, newKind: ItemType) => {
    setEditKind(newKind);
    if (newKind === originalKind) {
      resetEditKindImpact();
      return;
    }
    editKindImpactRequestRef.current += 1;
    const requestId = editKindImpactRequestRef.current;
    setEditKindImpactLoading(true);
    checkCategoryTypeImpact(id)
      .then((count) => {
        if (editKindImpactRequestRef.current === requestId) setEditKindImpactCount(count);
      })
      .catch(() => {
        if (editKindImpactRequestRef.current === requestId) setEditKindImpactCount(null);
      })
      .finally(() => {
        if (editKindImpactRequestRef.current === requestId) setEditKindImpactLoading(false);
      });
  };

  /** 空文字は「未設定」として許容し null を返す。それ以外で 1 以上の整数
   *  でなければ null を返しつつ、呼び出し元にエラー表示させるため isValid: false
   *  を返す（#752 セルフレビュー — 無効値をエラー表示なしに黙って捨てていた）。 */
  const parseDaysInput = (v: string): { value: number | null; isValid: boolean } => {
    if (v.trim() === "") return { value: null, isValid: true };
    const parsed = parseInt(v, 10);
    if (isNaN(parsed) || parsed < 1) return { value: null, isValid: false };
    return { value: parsed, isValid: true };
  };

  const handleCreate = async () => {
    if (!newName.trim()) return;
    if (newDaysError || !areFreezingDurationsValid(newFreezing)) return;
    try {
      await createCategory.mutateAsync({
        name: newName.trim(),
        color: newColor,
        icon: newIcon,
        daysUseAfterOpening: newDaysUseAfterOpening,
        kind: newKind,
        freezing: {
          freeze_days: Number(newFreezing.freezeDays),
          thaw_days: Number(newFreezing.thawDays),
        },
      });
      setNewName("");
      setNewFreezing({ freezeDays: "30", thawDays: "2" });
      setNewColor(null);
      setNewIcon(null);
      setNewDaysUseAfterOpening(null);
      setNewDaysError("");
      setNewKind(DEFAULT_ITEM_TYPE);
      toast(t("common:saveSuccess"), "success");
    } catch {
      // error is handled by the mutation's onError
    }
  };

  const handleUpdate = async () => {
    if (!editId || !editName.trim()) return;
    if (editDaysError || !areFreezingDurationsValid(editFreezing)) return;
    try {
      await updateCategory.mutateAsync({
        id: editId,
        name: editName.trim(),
        color: editColor,
        icon: editIcon,
        daysUseAfterOpening: editDaysUseAfterOpening,
        kind: editKind,
        freezing: {
          freeze_days: Number(editFreezing.freezeDays),
          thaw_days: Number(editFreezing.thawDays),
        },
      });
      setEditId(null);
      resetEditKindImpact();
      toast(t("common:saveSuccess"), "success");
    } catch {
      // error is handled by the mutation's onError
    }
  };

  const handleDeleteClick = async (id: string) => {
    setCheckingId(id);
    try {
      const count = await checkCategoryUsage(id);
      if (count > 0) {
        toast(t("categoryInUse"), "error");
        return;
      }
      setDeleteId(id);
    } catch {
      toast(t("common:unknownError"), "error");
    } finally {
      setCheckingId(null);
    }
  };

  const handleDelete = async () => {
    if (!deleteId) return;
    try {
      await deleteCategory.mutateAsync(deleteId);
      setDeleteId(null);
      toast(t("common:deleteSuccess"), "success");
    } catch {
      // error is handled by the mutation's onError
    }
  };

  /** カテゴリを一覧内の隣（上/下）と入れ替え、`sort_order` を振り直す（#1008）。 */
  const handleMove = (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= categories.length) return;
    const reordered = [...categories];
    const [moved] = reordered.splice(index, 1);
    if (!moved) return;
    reordered.splice(targetIndex, 0, moved);
    reorderCategories.mutate(reordered.map((c) => c.id));
  };

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <ConfirmDialog
        open={!!deleteId}
        title={t("deleteCategory")}
        message={t("deleteCategoryConfirm")}
        confirmLabel={tc("delete")}
        isConfirming={deleteCategory.isPending}
        onConfirm={() => {
          void handleDelete();
        }}
        onCancel={() => setDeleteId(null)}
      />

      <div className="flex items-center gap-4">
        <Button
          variant="ghost"
          size="icon"
          className="lg:hidden"
          aria-label={tc("back")}
          onClick={() => void navigate({ to: "/settings" })}
        >
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <h1 className="text-xl font-bold">{t("categories")}</h1>
      </div>

      {/* Add form */}
      <div className="space-y-2 rounded-lg border p-4">
        <div className="flex gap-2">
          <ColorDot color={newColor ?? DEFAULT_COLOR} className="mt-2 h-5 w-5 shrink-0" />
          <Input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={t("categoryName")}
            maxLength={40}
            disabled={createCategory.isPending || isError}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleCreate();
            }}
          />
          <Button
            onClick={() => {
              void handleCreate();
            }}
            disabled={createCategory.isPending || isError || !newName.trim()}
            size="icon"
            aria-label={tc("add")}
          >
            <Plus className="h-4 w-4" />
          </Button>
        </div>
        <FreezingDurationFields
          values={newFreezing}
          onChange={setNewFreezing}
          disabled={createCategory.isPending}
        />
        <ColorPicker value={newColor} onChange={setNewColor} />
        <IconPicker value={newIcon} onChange={setNewIcon} />
        <div className="space-y-2">
          <span className="text-xs text-muted-foreground">{t("categoryKind")}</span>
          <p id="new-category-kind-help" className="text-xs text-muted-foreground">
            {t("categoryKindHelp")}
          </p>
          <ItemTypeSelect
            aria-describedby="new-category-kind-help"
            value={newKind}
            onChange={setNewKind}
          />
        </div>
        <div className="space-y-2">
          <label htmlFor="new-category-days" className="text-xs text-muted-foreground">
            {t("items:daysUseAfterOpening")}
          </label>
          <Input
            id="new-category-days"
            type="number"
            min={1}
            className="w-28"
            placeholder="—"
            value={newDaysUseAfterOpening ?? ""}
            onChange={(e) => {
              const { value, isValid } = parseDaysInput(e.target.value);
              setNewDaysUseAfterOpening(value);
              setNewDaysError(isValid ? "" : t("items:daysUseAfterOpeningInvalid"));
            }}
            aria-invalid={!!newDaysError}
            aria-describedby={newDaysError ? "new-category-days-error" : undefined}
          />
          {newDaysError && (
            <p id="new-category-days-error" className="text-sm text-destructive">
              {newDaysError}
            </p>
          )}
        </div>
      </div>

      {/* List */}
      {isLoading ? (
        <div className="flex justify-center py-8">
          <Spinner />
        </div>
      ) : isError ? (
        <div
          role="alert"
          className="flex flex-col items-center gap-4 rounded-lg border border-destructive p-6 text-center text-destructive"
        >
          <p className="text-sm">{tc("unknownError")}</p>
          <Button variant="outline" size="sm" onClick={() => void refetch()}>
            {tc("retry")}
          </Button>
        </div>
      ) : categories.length === 0 ? (
        <p className="py-8 text-center text-muted-foreground">{t("noCategories")}</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {categories.map((c, index) => (
            <li key={c.id} className="space-y-2 p-4">
              {editId === c.id ? (
                <>
                  <div className="flex items-center gap-4">
                    <ColorDot color={editColor ?? DEFAULT_COLOR} className="h-5 w-5 shrink-0" />
                    <Input
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="flex-1"
                      autoFocus
                      maxLength={40}
                      disabled={updateCategory.isPending}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void handleUpdate();
                      }}
                    />
                    <Button
                      size="sm"
                      onClick={() => {
                        void handleUpdate();
                      }}
                      disabled={updateCategory.isPending || !editName.trim()}
                    >
                      {tc("save")}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setEditId(null);
                        resetEditKindImpact();
                      }}
                    >
                      {tc("cancel")}
                    </Button>
                  </div>
                  <FreezingDurationFields
                    values={editFreezing}
                    onChange={setEditFreezing}
                    disabled={updateCategory.isPending}
                  />
                  <ColorPicker value={editColor} onChange={setEditColor} />
                  <IconPicker value={editIcon} onChange={setEditIcon} />
                  <div className="space-y-2">
                    <span className="text-xs text-muted-foreground">{t("categoryKind")}</span>
                    <ItemTypeSelect
                      value={editKind}
                      onChange={(newKind) => handleEditKindChange(c.id, editOriginalKind, newKind)}
                      aria-describedby={
                        editKind !== editOriginalKind
                          ? `edit-category-kind-impact-${c.id}`
                          : undefined
                      }
                    />
                    {editKind !== editOriginalKind &&
                      (editKindImpactLoading ? (
                        <p
                          id={`edit-category-kind-impact-${c.id}`}
                          className="text-xs text-muted-foreground"
                        >
                          {tc("loading")}
                        </p>
                      ) : (
                        editKindImpactCount !== null && (
                          <p
                            id={`edit-category-kind-impact-${c.id}`}
                            role="status"
                            className="text-xs text-amber-600 dark:text-amber-500"
                          >
                            {t(
                              editKind === "daily_goods"
                                ? "categoryKindImpactToDailyGoods"
                                : "categoryKindImpactToFood",
                              { count: editKindImpactCount },
                            )}
                          </p>
                        )
                      ))}
                  </div>
                  <div className="space-y-2">
                    <label
                      htmlFor={`edit-category-days-${c.id}`}
                      className="text-xs text-muted-foreground"
                    >
                      {t("items:daysUseAfterOpening")}
                    </label>
                    <Input
                      id={`edit-category-days-${c.id}`}
                      type="number"
                      min={1}
                      className="w-28"
                      placeholder="—"
                      value={editDaysUseAfterOpening ?? ""}
                      onChange={(e) => {
                        const { value, isValid } = parseDaysInput(e.target.value);
                        setEditDaysUseAfterOpening(value);
                        setEditDaysError(isValid ? "" : t("items:daysUseAfterOpeningInvalid"));
                      }}
                      aria-invalid={!!editDaysError}
                      aria-describedby={
                        editDaysError ? `edit-category-days-error-${c.id}` : undefined
                      }
                    />
                    {editDaysError && (
                      <p
                        id={`edit-category-days-error-${c.id}`}
                        className="text-sm text-destructive"
                      >
                        {editDaysError}
                      </p>
                    )}
                  </div>
                </>
              ) : (
                <div className="flex items-center gap-4">
                  <ColorDot color={c.color ?? DEFAULT_COLOR} className="h-5 w-5 shrink-0" />
                  <MasterDataIcon icon={c.icon} />
                  <span className="flex-1">{c.name}</span>
                  {/* 既定（食料品）側にはバッジを出さず、日用品カテゴリだけ目印を付ける */}
                  {(c.kind ?? DEFAULT_ITEM_TYPE) === "daily_goods" && (
                    <span className="rounded-full border px-2 py-0 text-xs text-muted-foreground">
                      {ti(itemTypeLabelKey.daily_goods)}
                    </span>
                  )}
                  <UsageCountBadge count={usageCounts[c.id] ?? 0} />
                  <div className="flex flex-col gap-2">
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-10 w-10"
                      aria-label={tc("moveUp")}
                      disabled={index === 0 || reorderCategories.isPending}
                      onClick={() => handleMove(index, -1)}
                    >
                      <ChevronUp className="h-4 w-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-10 w-10"
                      aria-label={tc("moveDown")}
                      disabled={index === categories.length - 1 || reorderCategories.isPending}
                      onClick={() => handleMove(index, 1)}
                    >
                      <ChevronDown className="h-4 w-4" />
                    </Button>
                  </div>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={tc("edit")}
                    onClick={() => {
                      setEditId(c.id);
                      setEditFreezing({
                        freezeDays: String(c.freeze_days ?? 30),
                        thawDays: String(c.thaw_days ?? 2),
                      });
                      setEditName(c.name);
                      setEditColor(c.color ?? null);
                      setEditIcon(c.icon ?? null);
                      setEditDaysUseAfterOpening(c.days_use_after_opening ?? null);
                      setEditDaysError("");
                      setEditKind(c.kind ?? DEFAULT_ITEM_TYPE);
                      setEditOriginalKind(c.kind ?? DEFAULT_ITEM_TYPE);
                      resetEditKindImpact();
                    }}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="text-destructive"
                    aria-label={tc("delete")}
                    title={(usageCounts[c.id] ?? 0) > 0 ? t("categoryInUse") : undefined}
                    disabled={checkingId === c.id || (usageCounts[c.id] ?? 0) > 0}
                    onClick={() => {
                      void handleDeleteClick(c.id);
                    }}
                  >
                    {checkingId === c.id ? (
                      <Spinner className="h-4 w-4" />
                    ) : (
                      <Trash2 className="h-4 w-4" />
                    )}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export const Route = createFileRoute("/_auth/settings/categories")({
  component: CategoriesPage,
});
