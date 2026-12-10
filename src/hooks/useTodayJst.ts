import { useEffect, useState } from "react";

import { todayJst } from "@/lib/menuFormat";

const DAY_MS = 86_400_000;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
/** 0 時ちょうどに発火して前日を読まないよう、少しだけ遅らせる */
const MIDNIGHT_SLACK_MS = 1_000;

/** 次の JST 0 時までのミリ秒（0 時ちょうどなら 1 日分）。 */
export const msUntilNextJstMidnight = (now: Date = new Date()): number => {
  const elapsed = (((now.getTime() + JST_OFFSET_MS) % DAY_MS) + DAY_MS) % DAY_MS;
  return DAY_MS - elapsed;
};

/**
 * JST の今日（`YYYY-MM-DD`）。画面を開いたまま日付をまたいでも更新する（#1335）。
 * JST 0 時のタイマーに加え、バックグラウンドでタイマーが止まる PWA 向けに
 * タブ復帰（visibilitychange）・フォーカス時にも取り直す。
 */
export const useTodayJst = (): string => {
  const [today, setToday] = useState(() => todayJst());

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;

    const refresh = () => {
      setToday(todayJst());
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(refresh, msUntilNextJstMidnight() + MIDNIGHT_SLACK_MS);
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") refresh();
    };

    refresh();
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", refresh);
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", refresh);
    };
  }, []);

  return today;
};
