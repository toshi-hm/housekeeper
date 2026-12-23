import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { ArrowLeft, Loader2, Package } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isAuthConnectionError, loginSchema } from "@/lib/auth";
import { supabase } from "@/lib/supabase";

export const ForgotPasswordPage = () => {
  const { t } = useTranslation("auth");
  const [email, setEmail] = useState("");
  const [isSent, setIsSent] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setEmailError(null);
    const result = loginSchema.shape.email.safeParse(email.trim());
    if (!result.success) {
      setEmailError(t("emailInvalid"));
      return;
    }

    setIsLoading(true);
    try {
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(result.data);
      // 送信回数の超過や送信失敗は登録済みの宛先でだけ起きるため、画面で区別すると
      // 登録の有無が分かってしまう。サーバーへ届かなかった場合だけエラーにする。
      if (resetError && isAuthConnectionError(resetError)) {
        setError(t("resetConnectionError"));
        return;
      }
      setIsSent(true);
    } catch {
      setError(t("common:unknownError"));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-muted/30 px-4">
      <div className="mb-8 flex flex-col items-center">
        <div className="flex items-center gap-2 text-2xl font-bold text-primary">
          <Package className="h-8 w-8" />
          Housekeeper
        </div>
      </div>

      <Card className="w-full max-w-sm">
        <CardHeader className="pb-4" aria-live="polite">
          <CardTitle>{isSent ? t("resetEmailSentTitle") : t("resetPasswordTitle")}</CardTitle>
          <CardDescription>
            {isSent ? t("resetEmailSentBody") : t("resetEmailSubtitle")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isSent ? (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">{t("resetEmailSentHelp")}</p>
              <Button
                type="button"
                variant="ghost"
                className="w-full"
                onClick={() => setIsSent(false)}
              >
                <ArrowLeft className="mr-2 h-4 w-4" />
                {t("backToEmail")}
              </Button>
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                void handleSubmit(e);
              }}
              className="space-y-4"
            >
              {error && (
                <div
                  role="alert"
                  className="rounded-md border border-destructive bg-destructive/10 p-4 text-sm text-destructive"
                >
                  {error}
                </div>
              )}
              <div className="space-y-2">
                <Label htmlFor="email">{t("email")}</Label>
                <Input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t("emailPlaceholder")}
                  required
                  autoComplete="email"
                  aria-invalid={!!emailError}
                  aria-describedby={emailError ? "email-error" : undefined}
                />
                {emailError && (
                  <p id="email-error" className="text-xs text-destructive">
                    {emailError}
                  </p>
                )}
              </div>
              <Button type="submit" className="w-full" disabled={isLoading}>
                {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {t("resetSendLink")}
              </Button>
            </form>
          )}
        </CardContent>

        <div className="px-6 pb-6 text-center">
          <Link
            to="/login"
            className="text-xs text-muted-foreground underline-offset-4 hover:underline"
          >
            {t("backToSignIn")}
          </Link>
        </div>
      </Card>
    </div>
  );
};

export const Route = createFileRoute("/forgot-password")({
  beforeLoad: async () => {
    const { data } = await supabase.auth.getSession();
    if (data.session) {
      throw redirect({ to: "/" });
    }
  },
  component: ForgotPasswordPage,
});
