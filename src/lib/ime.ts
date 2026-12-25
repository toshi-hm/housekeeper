import type { KeyboardEvent } from "react";

/**
 * 日本語変換などの IME 入力中のキー操作か（#1474）。変換を確定する Enter を、追加や保存と
 * 取り違えないために使う。Safari は確定の Enter で `isComposing` が false になるため、
 * IME 処理中を表す `keyCode === 229` も見る。
 */
export const isImeKeyEvent = (e: KeyboardEvent): boolean =>
  e.nativeEvent.isComposing || e.keyCode === 229;
