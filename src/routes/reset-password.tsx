import { createFileRoute, useLocation } from "@tanstack/react-router";
import { Package } from "lucide-react";

import { PasswordResetPanel } from "@/components/organisms/PasswordResetPanel";

const ResetPasswordPage = () => {
  // token_hash はサーバーのログや Referer に残らないよう、URL のフラグメントで受け取る。
  const hash = useLocation({ select: (location) => location.hash });
  const tokenHash = new URLSearchParams(hash).get("token_hash");

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-muted/30 px-4">
      <div className="mb-8 flex items-center gap-2 text-2xl font-bold text-primary">
        <Package className="h-8 w-8" />
        Housekeeper
      </div>
      {/* 同じタブで新しいリンクを開いたときに最初からやり直すため key を付ける */}
      <PasswordResetPanel key={tokenHash} tokenHash={tokenHash} />
    </div>
  );
};

export const Route = createFileRoute("/reset-password")({
  component: ResetPasswordPage,
});
