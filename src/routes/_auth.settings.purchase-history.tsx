import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, History } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Skeleton } from "@/components/atoms/Skeleton";
import { PurchaseHistoryRow } from "@/components/molecules/PurchaseHistoryRow";
import { Button } from "@/components/ui/button";
import { usePurchaseHistory } from "@/hooks/usePurchaseHistory";
import { useUpsertShoppingItem } from "@/hooks/useShoppingList";
import { parseLocalDate } from "@/lib/dateUtils";
import { groupArchivedItemsByDate } from "@/lib/purchaseHistoryView";
import { useToast } from "@/lib/toast-context";

export const PurchaseHistoryPage = () => {
  const { t, i18n } = useTranslation("settings");
  const { t: tc } = useTranslation("common");
  const navigate = useNavigate();
  const { toast } = useToast();
  const {
    data: archivedItems = [],
    isLoading,
    isLoadingError: isError,
    refetch,
  } = usePurchaseHistory();
  const upsert = useUpsertShoppingItem();
  const [restockingId, setRestockingId] = useState<string | null>(null);

  const groups = groupArchivedItemsByDate(archivedItems);

  const handleRestock = async (id: string) => {
    const item = archivedItems.find((row) => row.id === id);
    if (!item) return;
    setRestockingId(id);
    try {
      await upsert.mutateAsync({
        name: item.name,
        desired_units: item.desired_units,
        note: item.note,
      });
      toast(t("shopping:restockSuccess"), "success");
    } catch {
      // Error toast is handled by useUpsertShoppingItem.onError
    } finally {
      setRestockingId(null);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-4">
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
        <h1 className="flex items-center gap-2 text-xl font-bold">
          <History className="h-5 w-5" />
          {t("purchaseHistory")}
        </h1>
      </div>

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="flex items-center gap-4 rounded-lg border p-4">
              <Skeleton className="h-4 flex-1" />
              <Skeleton className="h-8 w-16 rounded-md" />
            </div>
          ))}
        </div>
      ) : isError ? (
        <div className="flex flex-col items-center gap-4 rounded-lg border border-destructive p-6 text-center text-destructive">
          <p className="text-sm">{tc("unknownError")}</p>
          <Button variant="outline" size="sm" onClick={() => void refetch()}>
            {tc("retry")}
          </Button>
        </div>
      ) : groups.length === 0 ? (
        <p className="py-8 text-center text-muted-foreground">{t("purchaseHistoryEmpty")}</p>
      ) : (
        <div className="space-y-4">
          {groups.map((group) => (
            <div key={group.dateKey} className="space-y-2">
              <h2 className="text-sm font-semibold text-muted-foreground">
                {parseLocalDate(group.dateKey).toLocaleDateString(i18n.language, {
                  year: "numeric",
                  month: "long",
                  day: "numeric",
                })}
              </h2>
              <div className="space-y-2">
                {group.items.map((item) => (
                  <PurchaseHistoryRow
                    key={item.id}
                    id={item.id}
                    name={item.name}
                    desiredUnits={item.desired_units}
                    note={item.note}
                    onRestock={(id) => {
                      void handleRestock(id);
                    }}
                    isRestocking={restockingId === item.id}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const Route = createFileRoute("/_auth/settings/purchase-history")({
  component: PurchaseHistoryPage,
});
