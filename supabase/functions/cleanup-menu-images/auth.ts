// send-waste-digest/auth.ts と同一の CRON_SECRET 認証パターン（既存の慣習どおり Function 単位で複製）。
export const isAuthorizedCronRequest = (
  req: Request,
  expectedSecret: string | undefined,
): boolean => {
  if (!expectedSecret) return false;
  const provided = req.headers.get("X-Cron-Secret");
  return provided === expectedSecret;
};
