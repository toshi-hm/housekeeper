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

interface ResetResult {
  error: { status: number; code?: string; message: string } | null;
}

const resetPasswordForEmail = mock((_email: string): Promise<ResetResult> =>
  Promise.resolve({ error: null }),
);

mock.module("@/lib/supabase", () => ({ supabase: { auth: { resetPasswordForEmail } } }));

const { ForgotPasswordPage } = await import("./forgot-password");

beforeEach(() => {
  resetPasswordForEmail.mockClear();
  resetPasswordForEmail.mockResolvedValue({ error: null });
});

const submitEmail = async (email: string) => {
  const user = userEvent.setup();
  const rootRoute = createRootRoute({ component: ForgotPasswordPage });
  const router = createRouter({ routeTree: rootRoute, history: createMemoryHistory() });
  let rendered!: ReturnType<typeof render>;
  await act(async () => {
    rendered = render(
      <I18nextProvider i18n={i18n}>
        <RouterProvider router={router} />
      </I18nextProvider>,
    );
  });
  const { container } = rendered;
  await user.type(container.querySelector("#email")!, email);
  await act(async () => {
    fireEvent.submit(container.querySelector("form")!);
  });
  return rendered;
};

describe("ForgotPasswordPage (#1438)", () => {
  it("送信に成功すると、登録の有無を断定しない案内を表示する", async () => {
    const { container, getByText } = await submitEmail("user@example.com");
    await waitFor(() => expect(getByText(i18n.t("auth:resetEmailSentBody"))).not.toBeNull());
    expect(resetPasswordForEmail).toHaveBeenCalledWith("user@example.com");
    expect(container.querySelector("form")).toBeNull();
  });

  // 登録済みの宛先でだけ起きるエラーを見せると、登録の有無が分かってしまう。
  it.each([
    { status: 429, code: "over_email_send_rate_limit", message: "email rate limit exceeded" },
    { status: 400, code: "email_address_not_authorized", message: "not authorized" },
    { status: 500, code: "unexpected_failure", message: "Error sending recovery email" },
    { status: 504, message: "gateway timeout" },
  ])("APIが $status を返しても同じ案内を表示する", async (error) => {
    resetPasswordForEmail.mockResolvedValue({ error });
    const { getByText, queryByRole } = await submitEmail("user@example.com");
    await waitFor(() => expect(getByText(i18n.t("auth:resetEmailSentBody"))).not.toBeNull());
    expect(queryByRole("alert")).toBeNull();
  });

  it("サーバーへ届かなかった場合は通信エラーを表示し、入力を残す", async () => {
    resetPasswordForEmail.mockResolvedValue({ error: { status: 0, message: "Failed to fetch" } });
    const { container, getByRole } = await submitEmail("user@example.com");
    await waitFor(() =>
      expect(getByRole("alert").textContent).toBe(i18n.t("auth:resetConnectionError")),
    );
    expect((container.querySelector("#email") as HTMLInputElement).value).toBe("user@example.com");
  });

  it("メール形式が不正なら送信せず、入力欄にエラーを紐付ける", async () => {
    const { container } = await submitEmail("user@invalid");
    const input = container.querySelector("#email")!;
    expect(resetPasswordForEmail).not.toHaveBeenCalled();
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe("email-error");
  });
});
