import { Link } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";

import { PasswordStrength } from "@/components/atoms/PasswordStrength";
import { PasswordField } from "@/components/molecules/PasswordField";
import { TotpCodeInput } from "@/components/molecules/TotpCodeInput";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { isAuthConnectionError, passwordSchema } from "@/lib/auth";
import { resolvePendingTotpFactorId, totpCodeSchema, translateMfaError } from "@/lib/mfa";
import { createPasswordRecoveryClient, supabase } from "@/lib/supabase";

type Step = "start" | "mfa" | "password" | "done" | "invalid";

interface PasswordResetPanelProps {
  /** 再設定メールのリンクに含まれる token_hash。無ければリンク不正として扱う。 */
  tokenHash: string | null;
}

/**
 * 再設定メールのリンクから新しいパスワードを設定する（#1438, docs/specs/features/auth.md）。
 * リンクは「続ける」を押すまで使わない（メールの安全確認による先読みで失効させないため）。
 */
export const PasswordResetPanel = ({ tokenHash }: PasswordResetPanelProps) => {
  const { t } = useTranslation("auth");
  const { t: tm } = useTranslation("mfa");
  const [client] = useState(createPasswordRecoveryClient);
  const [step, setStep] = useState<Step>(tokenHash ? "start" : "invalid");
  const [factorId, setFactorId] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const start = async () => {
    if (!tokenHash) return;
    // リンクは1回しか使えないため、確認後の処理だけが失敗した再試行では使い直さない。
    const { data } = await client.auth.getSession();
    if (!data.session) {
      const { error: verifyError } = await client.auth.verifyOtp({
        token_hash: tokenHash,
        type: "recovery",
      });
      if (verifyError) {
        if (isAuthConnectionError(verifyError)) setError(t("resetConnectionError"));
        else if (verifyError.status === 429) setError(t("resetRateLimitedError"));
        else if ((verifyError.status ?? 0) >= 500) setError(t("common:unknownError"));
        else setStep("invalid");
        return;
      }
    }

    const pendingFactorId = await resolvePendingTotpFactorId(client.auth);
    if (pendingFactorId) {
      setFactorId(pendingFactorId);
      setStep("mfa");
    } else {
      setStep("password");
    }
  };

  const verifyMfa = async () => {
    const result = totpCodeSchema.safeParse(code);
    if (!result.success) {
      setFieldErrors({ code: tm("codeInvalid") });
      return;
    }
    const { error: mfaError } = await client.auth.mfa.challengeAndVerify({
      factorId,
      code: result.data,
    });
    if (mfaError) {
      setError(
        isAuthConnectionError(mfaError)
          ? t("resetConnectionError")
          : tm(translateMfaError(mfaError.message)),
      );
      return;
    }
    setStep("password");
  };

  const changePassword = async () => {
    const result = passwordSchema.safeParse(password);
    if (!result.success) {
      setFieldErrors({ password: t(result.error.issues[0]?.message ?? "common:unknownError") });
      return;
    }
    if (password !== confirmPassword) {
      setFieldErrors({ confirmPassword: t("confirmPasswordMismatch") });
      return;
    }

    const { data, error: updateError } = await client.auth.updateUser({ password });
    if (updateError) {
      if (isAuthConnectionError(updateError)) setError(t("resetConnectionError"));
      else if (updateError.code === "same_password") setError(t("resetSamePassword"));
      else if (updateError.code === "weak_password") setError(t("resetWeakPassword"));
      else if (updateError.name === "AuthSessionMissingError") setStep("invalid");
      else setError(t("passwordUpdateFailed"));
      return;
    }

    setStep("done");
    // ほかの端末のセッションは updateUser がサーバー側で破棄する。ここでは再設定用の
    // セッションと、このブラウザに残る同じ利用者のセッションを片付ける。
    await client.auth.signOut();
    const { data: current } = await supabase.auth.getSession();
    if (current.session?.user.id === data.user.id) {
      await supabase.auth.signOut({ scope: "local" });
    }
  };

  const handleSubmit = async (e: FormEvent, action: () => Promise<void>) => {
    e.preventDefault();
    setError(null);
    setFieldErrors({});
    setIsLoading(true);
    try {
      await action();
    } catch (err) {
      const isConnectionError =
        err instanceof Error && isAuthConnectionError(err as Error & { status?: number });
      setError(t(isConnectionError ? "resetConnectionError" : "common:unknownError"));
    } finally {
      setIsLoading(false);
    }
  };

  const renderForm = (action: () => Promise<void>, submitLabel: string, fields?: ReactNode) => (
    <form onSubmit={(e) => void handleSubmit(e, action)} className="space-y-4" noValidate>
      {error && (
        <div
          role="alert"
          className="rounded-md border border-destructive bg-destructive/10 p-4 text-sm text-destructive"
        >
          {error}
        </div>
      )}
      {fields}
      <Button type="submit" className="w-full" disabled={isLoading}>
        {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
        {submitLabel}
      </Button>
    </form>
  );

  const content = {
    start: {
      title: t("resetPasswordTitle"),
      description: t("resetStartSubtitle"),
      body: renderForm(start, t("resetContinue")),
    },
    mfa: {
      title: tm("loginChallengeTitle"),
      description: t("resetMfaSubtitle"),
      body: renderForm(
        verifyMfa,
        t("resetContinue"),
        <div className="space-y-2">
          <Label htmlFor="mfaCode">{tm("codeLabel")}</Label>
          <TotpCodeInput
            id="mfaCode"
            value={code}
            onChange={setCode}
            autoFocus
            aria-invalid={!!fieldErrors.code}
            aria-describedby={fieldErrors.code ? "mfaCode-error" : undefined}
          />
          {fieldErrors.code && (
            <p id="mfaCode-error" className="text-xs text-destructive">
              {fieldErrors.code}
            </p>
          )}
        </div>,
      ),
    },
    password: {
      title: t("resetNewPasswordTitle"),
      description: t("resetNewPasswordSubtitle"),
      body: renderForm(
        changePassword,
        t("changePassword"),
        <>
          <div>
            <PasswordField
              id="newPassword"
              label={t("newPassword")}
              value={password}
              onChange={setPassword}
              error={fieldErrors.password}
            />
            <PasswordStrength password={password} />
          </div>
          <PasswordField
            id="confirmPassword"
            label={t("newPasswordConfirm")}
            value={confirmPassword}
            onChange={setConfirmPassword}
            error={fieldErrors.confirmPassword}
          />
        </>,
      ),
    },
    done: {
      title: t("resetDoneTitle"),
      description: t("resetDoneBody"),
      body: (
        <Link to="/login" className={buttonVariants({ className: "w-full" })}>
          {t("signInButton")}
        </Link>
      ),
    },
    invalid: {
      title: t("resetLinkInvalidTitle"),
      description: t("resetLinkInvalidBody"),
      body: (
        <Link to="/forgot-password" className={buttonVariants({ className: "w-full" })}>
          {t("resetRequestAgain")}
        </Link>
      ),
    },
  } satisfies Record<Step, { title: string; description: string; body: ReactNode }>;

  const { title, description, body } = content[step];

  return (
    <Card className="w-full max-w-sm">
      <CardHeader className="pb-4" aria-live="polite">
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  );
};
