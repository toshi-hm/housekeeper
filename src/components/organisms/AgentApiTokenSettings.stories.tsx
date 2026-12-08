import type { Decorator, Meta, StoryObj } from "@storybook/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { AGENT_API_TOKENS_KEY } from "@/hooks/useAgentApiTokens";
import type { AgentApiToken } from "@/types/menu";

import { AgentApiTokenSettings } from "./AgentApiTokenSettings";

const sampleTokens: AgentApiToken[] = [
  {
    id: "token-1",
    name: "Muse",
    token_prefix: "hkp_AbCd",
    last_used_at: "2026-12-08T10:02:00Z",
    revoked_at: null,
    created_at: "2026-12-01T00:00:00Z",
  },
  {
    id: "token-2",
    name: "dots",
    token_prefix: "hkp_EfGh",
    last_used_at: null,
    revoked_at: "2026-12-05T00:00:00Z",
    created_at: "2026-11-20T00:00:00Z",
  },
];

/** Supabase に接続しないため、トークン一覧をキャッシュに入れておく */
const withTokens =
  (tokens: AgentApiToken[] | null): Decorator =>
  (Story) => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    if (tokens) queryClient.setQueryData(AGENT_API_TOKENS_KEY, tokens);
    return (
      <QueryClientProvider client={queryClient}>
        <div className="w-[360px]">
          <Story />
        </div>
      </QueryClientProvider>
    );
  };

const meta = {
  component: AgentApiTokenSettings,
  tags: ["autodocs"],
} satisfies Meta<typeof AgentApiTokenSettings>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  decorators: [withTokens(sampleTokens)],
};

export const Empty: Story = {
  decorators: [withTokens([])],
};

// キャッシュなし: Supabase 未接続のため読み込み中 → エラー表示になる
export const Loading: Story = {
  decorators: [withTokens(null)],
};
