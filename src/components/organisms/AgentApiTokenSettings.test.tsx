import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import * as useAgentApiTokensModule from "@/hooks/useAgentApiTokens";
import { ToastContext, type ToastContextValue } from "@/lib/toast-context";
import type { AgentApiToken } from "@/types/menu";

import i18n from "../../lib/i18n";
import { expectNoA11yViolations } from "../../test/a11y";
import { AgentApiTokenSettings } from "./AgentApiTokenSettings";

const tokens: AgentApiToken[] = [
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

let toastMock: ReturnType<typeof mock>;

const Wrapper = ({ children }: { children: ReactNode }) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const toastValue: ToastContextValue = {
    toasts: [],
    toast: toastMock as unknown as ToastContextValue["toast"],
    dismiss: () => {},
  };
  return (
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <ToastContext.Provider value={toastValue}>{children}</ToastContext.Provider>
      </I18nextProvider>
    </QueryClientProvider>
  );
};

interface TokensState {
  data?: AgentApiToken[];
  isLoading?: boolean;
  isError?: boolean;
}

describe("AgentApiTokenSettings", () => {
  let tokensState: TokensState;
  let createMutateAsync: ReturnType<typeof mock>;
  let revokeMutateAsync: ReturnType<typeof mock>;
  let writeText: ReturnType<typeof mock>;
  let spies: ReturnType<typeof spyOn>[];
  const originalClipboard = navigator.clipboard;

  beforeEach(() => {
    toastMock = mock(() => "toast-id");
    tokensState = { data: tokens };
    createMutateAsync = mock(async () => ({
      id: "token-3",
      token: "hkp_secretPlainToken",
      token_prefix: "hkp_secr",
    }));
    revokeMutateAsync = mock(async () => {});
    writeText = mock(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    spies = [
      spyOn(useAgentApiTokensModule, "useAgentApiTokens").mockImplementation(
        () =>
          ({
            data: tokensState.data,
            isLoading: tokensState.isLoading ?? false,
            isError: tokensState.isError ?? false,
            isLoadingError: (tokensState.isError ?? false) && !tokensState.data,
            refetch: mock(async () => {}),
          }) as unknown as ReturnType<typeof useAgentApiTokensModule.useAgentApiTokens>,
      ),
      spyOn(useAgentApiTokensModule, "useCreateAgentApiToken").mockReturnValue({
        mutateAsync: createMutateAsync,
        isPending: false,
      } as unknown as ReturnType<typeof useAgentApiTokensModule.useCreateAgentApiToken>),
      spyOn(useAgentApiTokensModule, "useRevokeAgentApiToken").mockReturnValue({
        mutateAsync: revokeMutateAsync,
        isPending: false,
      } as unknown as ReturnType<typeof useAgentApiTokensModule.useRevokeAgentApiToken>),
    ];
  });

  afterEach(() => {
    spies.forEach((spy) => spy.mockRestore());
    Object.defineProperty(navigator, "clipboard", {
      value: originalClipboard,
      configurable: true,
    });
  });

  it("エンドポイントとトークン一覧（失効済みは「無効」）を表示する", async () => {
    const { getByText, getByRole, queryByRole, container } = render(<AgentApiTokenSettings />, {
      wrapper: Wrapper,
    });
    expect(getByText(/\/functions\/v1\/menu-api$/)).toBeDefined();
    expect(getByText("Muse")).toBeDefined();
    expect(getByText("hkp_AbCd…")).toBeDefined();
    expect(getByText(i18n.t("menu:tokenRevoked"))).toBeDefined();
    expect(
      getByRole("button", { name: i18n.t("menu:revokeLabel", { name: "Muse" }) }),
    ).toBeDefined();
    expect(
      queryByRole("button", { name: i18n.t("menu:revokeLabel", { name: "dots" }) }),
    ).toBeNull();
    await expectNoA11yViolations(container);
  });

  it("エンドポイントをコピーできる", async () => {
    const { getByRole } = render(<AgentApiTokenSettings />, { wrapper: Wrapper });
    fireEvent.click(getByRole("button", { name: i18n.t("menu:copyEndpoint") }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(String((writeText.mock.calls[0] as unknown[])[0])).toMatch(/\/functions\/v1\/menu-api$/);
    await waitFor(() => expect(toastMock).toHaveBeenCalledWith(i18n.t("menu:copied"), "success"));
  });

  it("エージェント向け説明は API の各エンドポイントと JSON 形式を含む", async () => {
    const { getByRole } = render(<AgentApiTokenSettings />, { wrapper: Wrapper });
    fireEvent.click(getByRole("button", { name: i18n.t("menu:copyInstructions") }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const text = String((writeText.mock.calls[0] as unknown[])[0]);
    expect(text).toMatch(/GET \S+\/functions\/v1\/menu-api\/inventory/);
    expect(text).toMatch(/GET \S+\/functions\/v1\/menu-api\/menus\?from=/);
    expect(text).toMatch(/PUT \S+\/functions\/v1\/menu-api\/menus/);
    expect(text).toMatch(/DELETE \S+\/functions\/v1\/menu-api\/menus\?date=/);
    expect(text).toContain("Authorization: Bearer");
    expect(text).toContain('"days"');
    expect(text).toContain('"consume_amount"');
    expect(text).not.toContain("{{");
  });

  it("コピーに失敗したらエラー toast", async () => {
    writeText.mockImplementation(async () => {
      throw new Error("denied");
    });
    const { getByRole } = render(<AgentApiTokenSettings />, { wrapper: Wrapper });
    fireEvent.click(getByRole("button", { name: i18n.t("menu:copyEndpoint") }));
    await waitFor(() => expect(toastMock).toHaveBeenCalledWith(i18n.t("menu:copyFailed"), "error"));
  });

  it("名前が空なら発行しない", async () => {
    const user = userEvent.setup();
    const { getByRole } = render(<AgentApiTokenSettings />, { wrapper: Wrapper });
    await user.click(getByRole("button", { name: i18n.t("menu:createToken") }));
    expect(getByRole("alert").textContent).toBe(i18n.t("menu:tokenNameRequired"));
    expect(createMutateAsync).not.toHaveBeenCalled();
  });

  it("発行すると平文トークンを 1 回だけ表示し、閉じると消える", async () => {
    const user = userEvent.setup();
    const { getByRole, getByLabelText, findByText, queryByText } = render(
      <AgentApiTokenSettings />,
      { wrapper: Wrapper },
    );
    await user.type(getByLabelText(i18n.t("menu:tokenName")), " Muse ");
    await user.click(getByRole("button", { name: i18n.t("menu:createToken") }));
    expect(createMutateAsync).toHaveBeenCalledWith("Muse");
    expect(await findByText("hkp_secretPlainToken")).toBeDefined();
    expect(queryByText(i18n.t("menu:newTokenWarning"))).not.toBeNull();

    // userEvent.setup() は navigator.clipboard を自前の stub に差し替えるため、
    // コピーの検証は差し替え後の clipboard を読む
    await user.click(getByRole("button", { name: i18n.t("menu:copyToken") }));
    await waitFor(async () =>
      expect(await navigator.clipboard.readText()).toBe("hkp_secretPlainToken"),
    );

    await user.click(getByRole("button", { name: i18n.t("menu:done") }));
    expect(queryByText("hkp_secretPlainToken")).toBeNull();
  });

  it("無効化は確認ダイアログを経て実行する", async () => {
    const { getByRole, findByRole } = render(<AgentApiTokenSettings />, { wrapper: Wrapper });
    fireEvent.click(getByRole("button", { name: i18n.t("menu:revokeLabel", { name: "Muse" }) }));
    const dialog = await findByRole("alertdialog");
    expect(dialog.textContent).toContain(i18n.t("menu:revokeMessage", { name: "Muse" }));
    fireEvent.click(getByRole("button", { name: i18n.t("menu:revoke") }));
    await waitFor(() => expect(revokeMutateAsync).toHaveBeenCalledWith("token-1"));
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(i18n.t("menu:revokeSuccess"), "success"),
    );
  });

  it("トークンがなければ案内、読み込みエラーは再試行", () => {
    tokensState = { data: [] };
    const { getByText, unmount } = render(<AgentApiTokenSettings />, { wrapper: Wrapper });
    expect(getByText(i18n.t("menu:tokensEmpty"))).toBeDefined();
    unmount();

    tokensState = { isError: true };
    const { getAllByRole, getByRole } = render(<AgentApiTokenSettings />, { wrapper: Wrapper });
    expect(getAllByRole("alert")[0].textContent).toContain(i18n.t("menu:tokensLoadError"));
    expect(getByRole("button", { name: i18n.t("common:retry") })).toBeDefined();
  });

  it("裏での再取得だけが失敗しても、読み込み済みの一覧を出し続ける (#1607)", () => {
    tokensState = { data: tokens, isError: true };
    const { queryByText } = render(<AgentApiTokenSettings />, { wrapper: Wrapper });
    expect(queryByText(i18n.t("menu:tokensLoadError"))).toBeNull();
  });
});
