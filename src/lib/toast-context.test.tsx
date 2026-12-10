import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "bun:test";
import { type ReactNode } from "react";

import { ToastContext, type ToastContextValue, useToast } from "./toast-context";

describe("useToast", () => {
  it("throws a clear error when used outside ToastProvider", () => {
    expect(() => renderHook(() => useToast())).toThrow(
      "useToast must be used within ToastProvider",
    );
  });

  it("returns the value supplied by the nearest provider", () => {
    const value: ToastContextValue = {
      toasts: [],
      toast: () => "id-1",
      dismiss: () => {},
    };
    const wrapper = ({ children }: { children: ReactNode }) => (
      <ToastContext.Provider value={value}>{children}</ToastContext.Provider>
    );

    const { result } = renderHook(() => useToast(), { wrapper });

    expect(result.current).toBe(value);
  });
});
