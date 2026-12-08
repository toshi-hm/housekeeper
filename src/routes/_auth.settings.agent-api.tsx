import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useTranslation } from "react-i18next";

import { AgentApiTokenSettings } from "@/components/organisms/AgentApiTokenSettings";
import { Button } from "@/components/ui/button";

export const AgentApiSettingsPage = () => {
  const { t } = useTranslation("menu");
  const { t: tCommon } = useTranslation("common");
  const navigate = useNavigate();

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex items-center gap-4">
        <Button
          variant="ghost"
          size="icon"
          className="h-11 w-11"
          aria-label={tCommon("back")}
          onClick={() => void navigate({ to: "/settings" })}
        >
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <h1 className="text-xl font-bold">{t("agentApiTitle")}</h1>
      </div>
      <AgentApiTokenSettings />
    </div>
  );
};

export const Route = createFileRoute("/_auth/settings/agent-api")({
  component: AgentApiSettingsPage,
});
