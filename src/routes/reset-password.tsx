import { createFileRoute, useLocation } from "@tanstack/react-router";
import { Package } from "lucide-react";
import { useEffect, useState } from "react";

import { PasswordResetPanel } from "@/components/organisms/PasswordResetPanel";

const extractTokenHash = (hash: string): string | null =>
  new URLSearchParams(hash).get("token_hash") || null;

const ResetPasswordPage = () => {
  // token_hash はサーバーのログや Referer に残らないよう、URL のフラグメントで受け取り、
  // 読み取り後にブラウザ履歴から消す。
  const hash = useLocation({ select: (location) => location.hash });
  const hashToken = extractTokenHash(hash);
  const [tokenHash, setTokenHash] = useState<string | null>(hashToken);

  if (hashToken && hashToken !== tokenHash) {
    setTokenHash(hashToken);
  }

  useEffect(() => {
    if (window.location.hash) {
      window.history.replaceState(
        window.history.state,
        "",
        `${window.location.pathname}${window.location.search}`,
      );
    }
  }, [hash]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-muted/30 px-4">
      <div className="mb-8 flex flex-col items-center">
        <div className="flex items-center gap-2 text-2xl font-bold text-primary">
          <Package className="h-8 w-8" />
          Housekeeper
        </div>
      </div>
      {/* 同じタブで新しいリンクを開いたときに最初からやり直すため key を付ける */}
      <PasswordResetPanel key={tokenHash} tokenHash={tokenHash} />
    </div>
  );
};

export const Route = createFileRoute("/reset-password")({
  component: ResetPasswordPage,
});
