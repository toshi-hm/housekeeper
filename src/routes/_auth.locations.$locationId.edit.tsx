import { createFileRoute, useBlocker, useNavigate } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Spinner } from "@/components/atoms/Spinner";
import { ConfirmDialog } from "@/components/molecules/ConfirmDialog";
import { FloorPlanEditor } from "@/components/organisms/FloorPlanEditor";
import { Button } from "@/components/ui/button";
import {
  useDeleteFloorPlanStorageLocationMarker,
  useFloorPlan,
  useFloorPlanStorageLocationMarkers,
  useUpsertFloorPlan,
  useUpsertFloorPlanStorageLocationMarker,
} from "@/hooks/useFloorPlans";
import { useStorageLocations } from "@/hooks/useMasterData";
import { FloorPlanConflictError, OfflineError } from "@/lib/requireOnline";
import { useToast } from "@/lib/toast-context";
import {
  createEmptyFloorPlanDocument,
  type FloorPlan,
  type FloorPlanStorageLocationMarker,
} from "@/types/floorPlan";

export const FloorPlanEditorPage = () => {
  const { locationId } = Route.useParams();
  const { t } = useTranslation("common");
  const navigate = useNavigate();
  const { toast } = useToast();
  const [selectedStorageLocationId, setSelectedStorageLocationId] = useState(locationId);
  const [markerToDelete, setMarkerToDelete] = useState<FloorPlanStorageLocationMarker | null>(null);
  const {
    data: locations = [],
    isLoading: locationsLoading,
    refetch: refetchLocations,
  } = useStorageLocations();
  const {
    data: floorPlan,
    isLoading: floorPlanLoading,
    isLoadingError,
    refetch: refetchFloorPlan,
  } = useFloorPlan();
  const { data: storageLocationMarkers = [], isLoading: markersLoading } =
    useFloorPlanStorageLocationMarkers(floorPlan?.id ?? null);
  const saveFloorPlan = useUpsertFloorPlan();
  const saveStorageLocationMarker = useUpsertFloorPlanStorageLocationMarker();
  const deleteStorageLocationMarker = useDeleteFloorPlanStorageLocationMarker();
  // 描いている間は、ほかの端末で保存されても編集を始めた版のままにする。保存すると版の違いで
  // 競合になり、読み直すかを選べる（#1553）。描く前なら新しい版に差し替えてよい。
  const [editingPlan, setEditingPlan] = useState<FloorPlan | null | undefined>(undefined);
  const [isDirty, setIsDirty] = useState(false);
  // 保存に成功して画面を離れるときは確認しない。
  const isSavedRef = useRef(false);
  const leaveBlocker = useBlocker({
    shouldBlockFn: () => isDirty && !isSavedRef.current,
    enableBeforeUnload: () => isDirty && !isSavedRef.current,
    withResolver: true,
  });
  const latestPlan = floorPlan ?? null;
  if (
    !floorPlanLoading &&
    (editingPlan === undefined ||
      (!isDirty &&
        (latestPlan?.id !== editingPlan?.id || latestPlan?.revision !== editingPlan?.revision)))
  ) {
    setEditingPlan(latestPlan);
  }
  const location = locations.find((item) => item.id === locationId);

  if (locationsLoading || floorPlanLoading || markersLoading) {
    return (
      <div className="flex justify-center py-12">
        <Spinner />
      </div>
    );
  }

  const backToLocation = () =>
    void navigate({
      to: "/locations/$locationId",
      params: { locationId },
      search: { view: "2d" },
    });

  // 読み込み済みなら、再取得に失敗しても編集画面を外さない（描きかけの内容が消えるため、#1593）。
  if (!location || isLoadingError) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Button variant="ghost" size="icon" aria-label={t("back")} onClick={backToLocation}>
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <div
          role="alert"
          className="space-y-4 rounded-lg border border-destructive p-4 text-destructive"
        >
          <p className="text-sm">{t("unknownError")}</p>
          <Button
            variant="outline"
            onClick={() => void Promise.all([refetchLocations(), refetchFloorPlan()])}
          >
            {t("retry")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <ConfirmDialog
        open={markerToDelete !== null}
        title={t("confirmDeleteTitle")}
        message={t("mapDeleteMarkerConfirm")}
        confirmLabel={t("delete")}
        isConfirming={deleteStorageLocationMarker.isPending}
        onConfirm={() => {
          if (!markerToDelete) return;
          deleteStorageLocationMarker.mutate(
            { id: markerToDelete.id, floorPlanId: markerToDelete.floor_plan_id },
            { onSuccess: () => setMarkerToDelete(null) },
          );
        }}
        onCancel={() => setMarkerToDelete(null)}
      />
      <ConfirmDialog
        open={leaveBlocker.status === "blocked"}
        title={t("mapDiscardTitle")}
        message={t("mapDiscardMessage")}
        confirmLabel={t("mapDiscardConfirm")}
        onConfirm={() => leaveBlocker.proceed?.()}
        onCancel={() => leaveBlocker.reset?.()}
      />
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" aria-label={t("back")} onClick={backToLocation}>
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <div>
          <p className="text-sm text-muted-foreground">{location.name}</p>
          <h1 className="text-xl font-bold">{t("mapEditSharedFloorPlan")}</h1>
        </div>
      </div>
      <FloorPlanEditor
        key={`${editingPlan?.id ?? "new"}:${editingPlan?.revision ?? 0}`}
        initialDocument={editingPlan?.document ?? createEmptyFloorPlanDocument()}
        isSaving={saveFloorPlan.isPending}
        onDirtyChange={setIsDirty}
        storageLocationMarkers={storageLocationMarkers}
        storageLocations={locations}
        selectedStorageLocationId={selectedStorageLocationId}
        onSelectStorageLocation={setSelectedStorageLocationId}
        onDeleteStorageLocationMarker={setMarkerToDelete}
        onStorageLocationMarkerChange={(point) => {
          if (!floorPlan) {
            toast(t("mapSaveBeforeMarker"), "error");
            return;
          }
          saveStorageLocationMarker.mutate({
            floorPlanId: floorPlan.id,
            storageLocationId: selectedStorageLocationId,
            x: point.x,
            y: point.y,
          });
        }}
        onSave={(document) => {
          saveFloorPlan.mutate(
            {
              id: editingPlan?.id,
              name: editingPlan?.name ?? t("mapSharedFloorPlanName"),
              document,
              revision: editingPlan?.revision,
            },
            {
              onSuccess: () => {
                isSavedRef.current = true;
                toast(t("saveSuccess"), "success");
                void navigate({
                  to: "/locations/$locationId",
                  params: { locationId },
                  search: { view: "2d" },
                });
              },
              onError: (error) => {
                if (error instanceof FloorPlanConflictError) {
                  toast(t("mapFloorPlanConflict"), "error", {
                    action: {
                      label: t("mapReloadFloorPlan"),
                      onClick: () => {
                        void refetchFloorPlan().then(({ data, isSuccess }) => {
                          if (isSuccess) setEditingPlan(data ?? null);
                        });
                      },
                    },
                  });
                  return;
                }
                if (error instanceof OfflineError) {
                  toast(t("offlineError"), "error");
                  return;
                }
                toast(t("unknownError"), "error");
              },
            },
          );
        }}
      />
    </div>
  );
};

export const Route = createFileRoute("/_auth/locations/$locationId/edit")({
  component: FloorPlanEditorPage,
});
