import { Copy, KeyRound, Plus, X } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Skeleton } from "@/components/atoms/Skeleton";
import { Spinner } from "@/components/atoms/Spinner";
import { ConfirmDialog } from "@/components/molecules/ConfirmDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  useAgentApiTokens,
  useCreateAgentApiToken,
  useRevokeAgentApiToken,
} from "@/hooks/useAgentApiTokens";
import { formatMenuDateTime } from "@/lib/menuFormat";
import { useToast } from "@/lib/toast-context";
import type { AgentApiToken, CreatedAgentApiToken } from "@/types/menu";

const TOKEN_NAME_MAX_LENGTH = 50;

/** Edge Function `menu-api` のベース URL（agent-menu.md §3.2） */
const menuApiEndpoint = (): string => {
  const base = (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? "";
  return `${base.replace(/\/+$/, "")}/functions/v1/menu-api`;
};

/**
 * 設定画面「AI エージェント連携」。API エンドポイント・エージェント向け説明のコピー、
 * 個人用 API トークンの一覧・発行（平文は 1 回だけ表示）・無効化（agent-menu.md §2.3）。
 */
export const AgentApiTokenSettings = () => {
  const { t, i18n } = useTranslation("menu");
  const { t: tCommon } = useTranslation("common");
  const { toast } = useToast();
  const baseId = useId();
  const endpoint = menuApiEndpoint();

  const { data: tokens = [], isLoading, isLoadingError: isError, refetch } = useAgentApiTokens();
  const createToken = useCreateAgentApiToken();
  const revokeToken = useRevokeAgentApiToken();

  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [createdToken, setCreatedToken] = useState<CreatedAgentApiToken | null>(null);
  const [tokenToRevoke, setTokenToRevoke] = useState<AgentApiToken | null>(null);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(t("copied"), "success");
    } catch {
      toast(t("copyFailed"), "error");
    }
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed === "") {
      setNameError(t("tokenNameRequired"));
      return;
    }
    if (trimmed.length > TOKEN_NAME_MAX_LENGTH) {
      setNameError(t("tokenNameTooLong"));
      return;
    }
    setNameError(null);
    try {
      const created = await createToken.mutateAsync(trimmed);
      setCreatedToken(created);
      setName("");
    } catch {
      // エラー toast は useCreateAgentApiToken.onError が出す
    }
  };

  const handleRevoke = async () => {
    if (!tokenToRevoke) return;
    try {
      await revokeToken.mutateAsync(tokenToRevoke.id);
      toast(t("revokeSuccess"), "success");
    } catch {
      // エラー toast は useRevokeAgentApiToken.onError が出す
    } finally {
      setTokenToRevoke(null);
    }
  };

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">{t("agentApiDescription")}</p>

      <section aria-labelledby={`${baseId}-endpoint`} className="space-y-2">
        <h2 id={`${baseId}-endpoint`} className="text-sm font-semibold text-muted-foreground">
          {t("agentApiEndpoint")}
        </h2>
        <div className="flex items-center gap-2 rounded-lg border p-2">
          <code className="min-w-0 flex-1 text-xs break-all">{endpoint}</code>
          <Button
            variant="ghost"
            size="icon"
            className="h-11 w-11 shrink-0"
            onClick={() => void copy(endpoint)}
            aria-label={t("copyEndpoint")}
          >
            <Copy className="h-4 w-4" />
          </Button>
        </div>
        <Button
          variant="outline"
          className="min-h-11 w-full"
          onClick={() => void copy(t("agentInstructions", { endpoint }))}
        >
          <Copy className="mr-2 h-4 w-4" aria-hidden="true" />
          {t("copyInstructions")}
        </Button>
      </section>

      <section aria-labelledby={`${baseId}-tokens`} className="space-y-4">
        <h2
          id={`${baseId}-tokens`}
          className="flex items-center gap-2 text-sm font-semibold text-muted-foreground"
        >
          <KeyRound className="h-4 w-4" aria-hidden="true" />
          {t("tokens")}
        </h2>

        {createdToken ? (
          <div
            role="status"
            className="space-y-2 rounded-lg border border-primary bg-primary/5 p-4"
          >
            <div className="flex items-start justify-between gap-2">
              <p className="font-semibold">{t("newTokenTitle")}</p>
              <Button
                variant="ghost"
                size="icon"
                className="h-11 w-11 shrink-0"
                onClick={() => setCreatedToken(null)}
                aria-label={t("done")}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <p className="text-sm text-muted-foreground">{t("newTokenWarning")}</p>
            <div className="flex items-center gap-2 rounded-md border bg-background p-2">
              <code className="min-w-0 flex-1 text-xs break-all">{createdToken.token}</code>
              <Button
                variant="ghost"
                size="icon"
                className="h-11 w-11 shrink-0"
                onClick={() => void copy(createdToken.token)}
                aria-label={t("copyToken")}
              >
                <Copy className="h-4 w-4" />
              </Button>
            </div>
          </div>
        ) : null}

        <form onSubmit={(e) => void handleCreate(e)} noValidate className="space-y-1">
          <Label htmlFor={`${baseId}-name`}>{t("tokenName")}</Label>
          <div className="flex gap-2">
            <Input
              id={`${baseId}-name`}
              value={name}
              maxLength={TOKEN_NAME_MAX_LENGTH}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={nameError !== null}
              aria-describedby={nameError ? `${baseId}-name-error` : undefined}
              className="h-11"
            />
            <Button type="submit" className="min-h-11 shrink-0" disabled={createToken.isPending}>
              {createToken.isPending ? (
                <Spinner className="mr-2 h-4 w-4" />
              ) : (
                <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              {t("createToken")}
            </Button>
          </div>
          {nameError ? (
            <p id={`${baseId}-name-error`} role="alert" className="text-xs text-destructive">
              {nameError}
            </p>
          ) : null}
        </form>

        {isLoading ? (
          <div role="status" aria-busy="true" aria-label={tCommon("loading")} className="space-y-2">
            <Skeleton className="h-14 w-full rounded-lg" />
            <Skeleton className="h-14 w-full rounded-lg" />
          </div>
        ) : isError ? (
          <div
            role="alert"
            className="space-y-2 rounded-lg border border-destructive p-4 text-sm text-destructive"
          >
            <p>{t("tokensLoadError")}</p>
            <Button variant="outline" className="min-h-11" onClick={() => void refetch()}>
              {tCommon("retry")}
            </Button>
          </div>
        ) : tokens.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("tokensEmpty")}</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {tokens.map((token) => (
              <li key={token.id} className="flex items-center gap-2 p-4">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{token.name}</p>
                  <p className="text-xs text-muted-foreground">
                    <code>{token.token_prefix}…</code>
                    {" · "}
                    {token.last_used_at
                      ? t("tokenLastUsed", {
                          date: formatMenuDateTime(token.last_used_at, i18n.language),
                        })
                      : t("tokenNeverUsed")}
                  </p>
                </div>
                {token.revoked_at ? (
                  <Badge variant="secondary" className="shrink-0">
                    {t("tokenRevoked")}
                  </Badge>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    className="min-h-11 shrink-0 text-destructive hover:text-destructive"
                    onClick={() => setTokenToRevoke(token)}
                    aria-label={t("revokeLabel", { name: token.name })}
                  >
                    {t("revoke")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <ConfirmDialog
        open={tokenToRevoke !== null}
        title={t("revokeTitle")}
        message={t("revokeMessage", { name: tokenToRevoke?.name ?? "" })}
        confirmLabel={t("revoke")}
        isConfirming={revokeToken.isPending}
        onConfirm={() => void handleRevoke()}
        onCancel={() => setTokenToRevoke(null)}
      />
    </div>
  );
};
