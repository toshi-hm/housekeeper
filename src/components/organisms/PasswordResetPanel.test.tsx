import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, mock } from "bun:test";
import { I18nextProvider } from "react-i18next";

import i18n from "@/lib/i18n";

interface StubError {
  name?: string;
  status?: number;
  code?: string;
  message: string;
}

const USER_ID = "user-1";

let recoverySession: { user: { id: string } } | null = null;
let currentUserId: string | null = null;
let nextLevel: "aal1" | "aal2" = "aal1";

const verifyOtp = mock((_params: unknown): Promise<{ error: StubError | null }> => {
  recoverySession = { user: { id: USER_ID } };
  return Promise.resolve({ error: null });
});
const listFactors = mock((): Promise<{ data: unknown; error: StubError | null }> =>
  Promise.resolve({
    data: { totp: [{ id: "factor-1", factor_type: "totp", status: "verified" }] },
    error: null,
  }),
);
const challengeAndVerify = mock((_params: unknown): Promise<{ error: StubError | null }> =>
  Promise.resolve({ error: null }),
);
const updateUser = mock((_params: unknown): Promise<{ data: unknown; error: StubError | null }> =>
  Promise.resolve({ data: { user: { id: USER_ID } }, error: null }),
);
const recoverySignOut = mock(() => Promise.resolve({ error: null }));
const mainSignOut = mock((_options: unknown) => Promise.resolve({ error: null }));

mock.module("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: () =>
        Promise.resolve({
          data: { session: currentUserId ? { user: { id: currentUserId } } : null },
        }),
      signOut: mainSignOut,
    },
  },
  createPasswordRecoveryClient: () => ({
    auth: {
      getSession: () => Promise.resolve({ data: { session: recoverySession } }),
      verifyOtp,
      updateUser,
      signOut: recoverySignOut,
      mfa: {
        getAuthenticatorAssuranceLevel: () =>
          Promise.resolve({ data: { currentLevel: "aal1", nextLevel }, error: null }),
        listFactors,
        challengeAndVerify,
      },
    },
  }),
}));

const { PasswordResetPanel } = await import("./PasswordResetPanel");

beforeEach(() => {
  recoverySession = null;
  currentUserId = null;
  nextLevel = "aal1";
  for (const fn of [
    verifyOtp,
    listFactors,
    challengeAndVerify,
    updateUser,
    recoverySignOut,
    mainSignOut,
  ]) {
    fn.mockClear();
  }
});

const renderPanel = async (tokenHash: string | null = "hash-1") => {
  const rootRoute = createRootRoute({
    component: () => <PasswordResetPanel tokenHash={tokenHash} />,
  });
  const router = createRouter({ routeTree: rootRoute, history: createMemoryHistory() });
  let rendered!: ReturnType<typeof render>;
  await act(async () => {
    rendered = render(
      <I18nextProvider i18n={i18n}>
        <RouterProvider router={router} />
      </I18nextProvider>,
    );
  });
  const submit = () =>
    act(async () => {
      fireEvent.submit(rendered.container.querySelector("form")!);
    });
  const type = (selector: string, value: string) =>
    userEvent.setup().type(rendered.container.querySelector(selector)!, value);
  const expectText = (key: string) =>
    waitFor(() => expect(rendered.container.textContent).toContain(i18n.t(key)));
  return { ...rendered, submit, type, expectText };
};

const fillPassword = async (
  type: (selector: string, value: string) => Promise<void>,
  password = "Abcd1234!",
  confirm = password,
) => {
  await type("#newPassword", password);
  await type("#confirmPassword", confirm);
};

describe("PasswordResetPanel (#1438)", () => {
  it("リンクを開いただけでは使用せず、「続ける」で検証してパスワードを変更できる", async () => {
    const { submit, type, expectText } = await renderPanel();
    expect(verifyOtp).not.toHaveBeenCalled();

    await submit();
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: "hash-1", type: "recovery" });
    await expectText("auth:resetNewPasswordTitle");

    await fillPassword(type);
    await submit();
    await expectText("auth:resetDoneTitle");
    expect(updateUser).toHaveBeenCalledWith({ password: "Abcd1234!" });
    expect(recoverySignOut).toHaveBeenCalledTimes(1);
    expect(mainSignOut).not.toHaveBeenCalled();
  });

  it("MFAが有効なら、コードを確認するまで新しいパスワードの入力に進めない", async () => {
    nextLevel = "aal2";
    challengeAndVerify.mockResolvedValueOnce({
      error: { status: 422, message: "Invalid TOTP code entered" },
    });
    const { container, submit, type, expectText } = await renderPanel();
    await submit();
    await expectText("auth:resetMfaSubtitle");
    expect(container.querySelector("#newPassword")).toBeNull();

    await type("#mfaCode", "123456");
    await submit();
    await expectText("mfa:codeInvalidOrExpired");
    expect(container.querySelector("#newPassword")).toBeNull();

    await submit();
    await expectText("auth:resetNewPasswordTitle");
    expect(challengeAndVerify).toHaveBeenLastCalledWith({ factorId: "factor-1", code: "123456" });
  });

  it("token_hashがないリンクは、送り直しへ案内する", async () => {
    const { container, expectText } = await renderPanel(null);
    await expectText("auth:resetLinkInvalidTitle");
    expect(container.querySelector('a[href="/forgot-password"]')).not.toBeNull();
  });

  it("期限切れ・使用済みのリンクは、送り直しへ案内する", async () => {
    verifyOtp.mockResolvedValueOnce({
      error: { status: 403, code: "otp_expired", message: "Email link is invalid or has expired" },
    });
    const { submit, expectText } = await renderPanel();
    await submit();
    await expectText("auth:resetLinkInvalidTitle");
  });

  it("検証の通信エラーでは同じ画面に残り、再試行できる", async () => {
    verifyOtp.mockResolvedValueOnce({ error: { status: 0, message: "Failed to fetch" } });
    const { submit, expectText } = await renderPanel();
    await submit();
    await expectText("auth:resetConnectionError");
    await submit();
    await expectText("auth:resetNewPasswordTitle");
  });

  it("リンク使用後に失敗した場合、再試行でリンクを使い直さない", async () => {
    nextLevel = "aal2";
    listFactors.mockResolvedValueOnce({
      data: null,
      error: Object.assign(new Error("Failed to fetch"), { status: 0 }),
    });
    const { submit, expectText } = await renderPanel();
    await submit();
    await expectText("auth:resetConnectionError");
    await submit();
    await expectText("auth:resetMfaSubtitle");
    expect(verifyOtp).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ status: 0, message: "Failed to fetch" }, "auth:resetConnectionError"],
    [{ status: 422, code: "same_password", message: "same" }, "auth:resetSamePassword"],
    [{ status: 422, code: "weak_password", message: "weak" }, "auth:resetWeakPassword"],
    [{ status: 401, code: "insufficient_aal", message: "aal2" }, "auth:passwordUpdateFailed"],
    [{ name: "AuthSessionMissingError", message: "missing" }, "auth:resetLinkInvalidTitle"],
  ])("変更の失敗 %j では完了にしない", async (error, key) => {
    updateUser.mockResolvedValueOnce({ data: { user: null }, error });
    const { container, submit, type, expectText } = await renderPanel();
    await submit();
    await fillPassword(type);
    await submit();
    await expectText(key);
    expect(container.textContent).not.toContain(i18n.t("auth:resetDoneTitle"));
    expect(recoverySignOut).not.toHaveBeenCalled();
  });

  it("入力の誤りは送信せず、入力欄にエラーを紐付ける", async () => {
    const { container, submit, type } = await renderPanel();
    await submit();
    await submit();
    expect(container.querySelector("#newPassword")!.getAttribute("aria-describedby")).toBe(
      "newPassword-error",
    );
    await fillPassword(type, "Abcd1234!", "Different1!");
    await submit();
    expect(container.querySelector("#confirmPassword")!.getAttribute("aria-describedby")).toBe(
      "confirmPassword-error",
    );
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("このブラウザに残る同じ利用者のセッションは破棄し、別の利用者は維持する", async () => {
    for (const [userId, calls] of [
      ["another-user", 0],
      [USER_ID, 1],
    ] as const) {
      currentUserId = userId;
      recoverySession = null;
      const { submit, type, expectText, unmount } = await renderPanel();
      await submit();
      await fillPassword(type);
      await submit();
      await expectText("auth:resetDoneTitle");
      await waitFor(() => expect(mainSignOut).toHaveBeenCalledTimes(calls));
      unmount();
    }
    expect(mainSignOut).toHaveBeenCalledWith({ scope: "local" });
  });
});
