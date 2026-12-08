import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { OfflineError, requireOnline } from "@/lib/requireOnline";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/lib/toast-context";
import type { AgentApiToken, CreatedAgentApiToken } from "@/types/menu";

export type { AgentApiToken, CreatedAgentApiToken } from "@/types/menu";

/**
 * AI エージェント連携の個人用 API トークン（docs/specs/features/agent-menu.md §2.3 / §4.1）。
 * 一覧は RLS で自分のトークンだけ。token_hash は列単位 grant で authenticated に見せていないため、
 * `select("*")` は使わず列を明示する。
 */

export const AGENT_API_TOKENS_KEY = ["agent-api-tokens"] as const;

const AGENT_API_TOKEN_COLUMNS = "id, name, token_prefix, last_used_at, revoked_at, created_at";

export const fetchAgentApiTokens = async (): Promise<AgentApiToken[]> => {
  const { data, error } = await supabase
    .from("agent_api_tokens")
    .select(AGENT_API_TOKEN_COLUMNS)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as AgentApiToken[];
};

export const useAgentApiTokens = () =>
  useQuery<AgentApiToken[]>({
    queryKey: AGENT_API_TOKENS_KEY,
    queryFn: fetchAgentApiTokens,
    staleTime: 30_000,
  });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** トークンを発行する。平文 `token` は戻り値でしか取得できない（DB には hash のみ）。 */
export const createAgentApiToken = async (name: string): Promise<CreatedAgentApiToken> => {
  requireOnline();
  const { data, error } = await supabase.rpc("create_agent_api_token", { p_name: name.trim() });
  if (error) throw new Error(error.message);
  const result: unknown = data;
  if (
    !isRecord(result) ||
    typeof result.id !== "string" ||
    typeof result.token !== "string" ||
    typeof result.token_prefix !== "string"
  ) {
    throw new Error("Unexpected create_agent_api_token response");
  }
  return { id: result.id, token: result.token, token_prefix: result.token_prefix };
};

/** トークンを失効させる（復活はできない）。 */
export const revokeAgentApiToken = async (id: string): Promise<void> => {
  requireOnline();
  const { error } = await supabase
    .from("agent_api_tokens")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", id)
    .is("revoked_at", null);
  if (error) throw new Error(error.message);
};

const useTokenMutationErrorToast = () => {
  const { toast } = useToast();
  const { t } = useTranslation("common");
  return (error: Error) => {
    if (error instanceof OfflineError) toast(t("offlineError"), "error");
    else toast(t("unknownError"), "error");
  };
};

export const useCreateAgentApiToken = () => {
  const qc = useQueryClient();
  const onError = useTokenMutationErrorToast();
  return useMutation({
    mutationFn: createAgentApiToken,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: AGENT_API_TOKENS_KEY });
    },
    onError,
  });
};

export const useRevokeAgentApiToken = () => {
  const qc = useQueryClient();
  const onError = useTokenMutationErrorToast();
  return useMutation({
    mutationFn: revokeAgentApiToken,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: AGENT_API_TOKENS_KEY });
    },
    onError,
  });
};
