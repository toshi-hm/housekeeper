import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, setSystemTime, test, vi } from "bun:test";

import { msUntilNextJstMidnight, useTodayJst } from "@/hooks/useTodayJst";

afterEach(() => {
  vi.useRealTimers();
  setSystemTime();
});

describe("msUntilNextJstMidnight", () => {
  test("JST 23:59:00 なら 60 秒", () => {
    // 2026-12-10T23:59:00+09:00
    expect(msUntilNextJstMidnight(new Date("2026-12-10T14:59:00Z"))).toBe(60_000);
  });

  test("JST 0 時ちょうどなら 1 日分", () => {
    expect(msUntilNextJstMidnight(new Date("2026-12-10T15:00:00Z"))).toBe(86_400_000);
  });

  test("端末のタイムゾーンではなく JST で計算する（UTC 0 時は JST 9 時）", () => {
    expect(msUntilNextJstMidnight(new Date("2026-12-10T00:00:00Z"))).toBe(15 * 60 * 60 * 1000);
  });
});

describe("useTodayJst", () => {
  test("JST の今日を返す", () => {
    setSystemTime(new Date("2026-12-10T15:30:00Z")); // JST 12/11 00:30
    const { result } = renderHook(() => useTodayJst());
    expect(result.current).toBe("2026-12-11");
  });

  test("開いたまま JST 0 時を過ぎると翌日に更新する", () => {
    vi.useFakeTimers();
    setSystemTime(new Date("2026-12-10T14:59:00Z")); // JST 12/10 23:59
    const { result } = renderHook(() => useTodayJst());
    expect(result.current).toBe("2026-12-10");

    // タイマーは 0 時 + 1 秒後に 1 回だけ発火する（時計は手で進める）
    act(() => {
      vi.advanceTimersByTime(59_000);
    });
    expect(result.current).toBe("2026-12-10");

    setSystemTime(new Date("2026-12-10T15:00:01Z")); // JST 12/11 00:00:01
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(result.current).toBe("2026-12-11");
  });

  test("タブ復帰（visibilitychange）・フォーカス時に取り直す", () => {
    setSystemTime(new Date("2026-12-10T14:00:00Z")); // JST 12/10 23:00
    const { result } = renderHook(() => useTodayJst());
    expect(result.current).toBe("2026-12-10");

    // タイマーが止まっていた間に日付が変わった想定
    setSystemTime(new Date("2026-12-11T01:00:00Z")); // JST 12/11 10:00
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(result.current).toBe("2026-12-11");

    setSystemTime(new Date("2026-12-12T01:00:00Z")); // JST 12/12 10:00
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(result.current).toBe("2026-12-12");
  });

  test("アンマウント後はイベントで更新しない（リスナーを外す）", () => {
    const removeDoc = vi.spyOn(document, "removeEventListener");
    const removeWin = vi.spyOn(window, "removeEventListener");
    const { unmount } = renderHook(() => useTodayJst());
    unmount();
    expect(removeDoc).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
    expect(removeWin).toHaveBeenCalledWith("focus", expect.any(Function));
    removeDoc.mockRestore();
    removeWin.mockRestore();
  });
});
