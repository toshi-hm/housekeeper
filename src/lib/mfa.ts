import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

// ---------------------------------------------------------------------------
// TOTP code validation
// ---------------------------------------------------------------------------

// messageはi18nキー（mfa namespace）。呼び出し側でt()に通してから表示すること（#620）。
export const totpCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "codeInvalid");

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface MfaFactorSummary {
  id: string;
  factorType: string;
  status: "verified" | "unverified";
}

export interface AuthenticatorAssuranceLevel {
  currentLevel: string | null;
  nextLevel: string | null;
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

/** アカウントに有効化済み（verified）のTOTP factorが存在するかどうか。 */
export const hasVerifiedTotpFactor = (factors: MfaFactorSummary[]): boolean =>
  factors.some((f) => f.factorType === "totp" && f.status === "verified");

/**
 * ログイン時のチャレンジに使う、verified状態のTOTP factorを1件選ぶ。
 * 複数存在する場合は先頭を採用する。
 */
export const selectVerifiedTotpFactor = (factors: MfaFactorSummary[]): MfaFactorSummary | null =>
  factors.find((f) => f.factorType === "totp" && f.status === "verified") ?? null;

/**
 * `supabase.auth.mfa.getAuthenticatorAssuranceLevel()` の結果から、
 * aal2への昇格（MFAコード入力）がまだ完了していないかどうかを判定する。
 */
export const isMfaChallengeRequired = (
  aal: AuthenticatorAssuranceLevel | null | undefined,
): boolean => {
  if (!aal) return true;
  // 新しいSDKは将来追加されるAALも文字列で返し得る。未知の値は認証済みとみなさない。
  const isKnownLevel = (level: string | null) =>
    level === null || level === "aal1" || level === "aal2";
  if (!isKnownLevel(aal.currentLevel) || !isKnownLevel(aal.nextLevel)) return true;
  return aal.nextLevel === "aal2" && aal.nextLevel !== aal.currentLevel;
};

/**
 * セッションがaal2への昇格（=MFAコード入力）待ちの場合、
 * チャレンジ対象のverified TOTP factorIdを返す。未完了でなければnull。
 */
export const resolvePendingTotpFactorId = async (
  auth: SupabaseClient["auth"],
): Promise<string | null> => {
  const { data: aal, error: aalError } = await auth.mfa.getAuthenticatorAssuranceLevel();
  if (aalError) throw aalError;
  if (!isMfaChallengeRequired(aal)) return null;

  const { data: factorsData, error } = await auth.mfa.listFactors();
  if (error) throw error;

  const factor = selectVerifiedTotpFactor(
    factorsData.totp.map((f) => ({ id: f.id, factorType: f.factor_type, status: f.status })),
  );
  if (!factor) throw new Error("Verified MFA factor not found");
  return factor.id;
};

// ---------------------------------------------------------------------------
// Error translation
// ---------------------------------------------------------------------------

/**
 * SupabaseのMFAエラーメッセージを、表示用のi18nキー（mfa namespace）へ変換する。
 * 呼び出し側で t() に通してから表示すること（#620）。
 */
export const translateMfaError = (message: string): string => {
  if (message.includes("Invalid TOTP code") || message.includes("invalid_code")) {
    return "codeInvalidOrExpired";
  }
  if (message.includes("factor is not verified") || message.includes("not_verified")) {
    return "verificationFailed";
  }
  if (message.includes("over_email_send_rate_limit") || message.includes("rate limit")) {
    return "rateLimitError";
  }
  if (message.includes("mfa_factor_not_found") || message.includes("Factor not found")) {
    return "factorNotFound";
  }
  return "verifyFailed";
};
