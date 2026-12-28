import { act, render, waitFor } from "@testing-library/react";
import { describe, expect, mock, test } from "bun:test";
import { StrictMode } from "react";
import { I18nextProvider } from "react-i18next";

import i18n from "@/lib/i18n";

type DecodeCallback = (
  result: { getText: () => string } | undefined,
  err: Error | undefined,
) => void;

const stopMock = mock(() => undefined);
let capturedCallback: DecodeCallback | null = null;
let resolveDecode: ((controls: { stop: () => void }) => void) | null = null;
let deferDecode = false;
let videoInputDevices: MediaDeviceInfo[] = [];
const decodeFromVideoDeviceMock = mock(
  (_deviceId: string | undefined, _video: HTMLVideoElement, callback: DecodeCallback) => {
    capturedCallback = callback;
    if (deferDecode) {
      return new Promise<{ stop: () => void }>((resolve) => {
        resolveDecode = resolve;
      });
    }
    return Promise.resolve({ stop: stopMock });
  },
);

mock.module("@zxing/browser", () => ({
  BrowserMultiFormatReader: class {
    static listVideoInputDevices = mock(() => Promise.resolve(videoInputDevices));
    decodeFromVideoDevice = decodeFromVideoDeviceMock;
  },
}));

const { BarcodeScanner } = await import("./BarcodeScanner");

describe("BarcodeScanner", () => {
  test("同一バーコードの連続検出でもonScanは1回だけ呼ばれ、検出後にstopが呼ばれる", async () => {
    const onScan = mock(() => undefined);
    const onClose = mock(() => undefined);

    await act(async () => {
      render(
        <I18nextProvider i18n={i18n}>
          <BarcodeScanner onScan={onScan} onClose={onClose} />
        </I18nextProvider>,
      );
    });

    await waitFor(() => expect(capturedCallback).not.toBeNull());

    act(() => {
      capturedCallback?.({ getText: () => "4901234567894" }, undefined);
      capturedCallback?.({ getText: () => "4901234567894" }, undefined);
      capturedCallback?.({ getText: () => "4901234567894" }, undefined);
    });

    expect(onScan).toHaveBeenCalledTimes(1);
    expect(onScan).toHaveBeenCalledWith("4901234567894");
    expect(stopMock).toHaveBeenCalled();
  });

  test("親が新しい onScan で再描画しても、カメラを起動し直さず、新しい onScan を呼ぶ (#1522)", async () => {
    decodeFromVideoDeviceMock.mockClear();
    const oldOnScan = mock(() => undefined);
    const newOnScan = mock(() => undefined);
    const view = (onScan: () => undefined) => (
      <I18nextProvider i18n={i18n}>
        <BarcodeScanner onScan={onScan} onClose={() => undefined} />
      </I18nextProvider>
    );

    let rerender!: (ui: React.ReactElement) => void;
    await act(async () => {
      rerender = render(view(oldOnScan)).rerender;
    });
    await waitFor(() => expect(decodeFromVideoDeviceMock).toHaveBeenCalledTimes(1));
    await act(async () => rerender(view(newOnScan)));

    expect(decodeFromVideoDeviceMock).toHaveBeenCalledTimes(1);
    act(() => capturedCallback?.({ getText: () => "4901234567894" }, undefined));
    expect(oldOnScan).not.toHaveBeenCalled();
    expect(newOnScan).toHaveBeenCalledTimes(1);
  });

  test("カメラ取得中にアンマウントされた場合、取得完了後にストリームが停止される（#651）", async () => {
    deferDecode = true;
    const onScan = mock(() => undefined);
    const onClose = mock(() => undefined);
    const lateStopMock = mock(() => undefined);

    let unmount!: () => void;
    await act(async () => {
      const result = render(
        <I18nextProvider i18n={i18n}>
          <BarcodeScanner onScan={onScan} onClose={onClose} />
        </I18nextProvider>,
      );
      unmount = result.unmount;
    });

    act(() => {
      unmount();
    });

    await act(async () => {
      resolveDecode?.({ stop: lateStopMock });
      await Promise.resolve();
    });

    expect(lateStopMock).toHaveBeenCalled();
    deferDecode = false;
  });

  test("StrictModeのマウント→アンマウント→再マウント後もカメラが起動状態に到達する（#651の修正の回帰防止）", async () => {
    const onScan = mock(() => undefined);
    const onClose = mock(() => undefined);

    const { queryByText } = await act(async () => {
      return render(
        <StrictMode>
          <I18nextProvider i18n={i18n}>
            <BarcodeScanner onScan={onScan} onClose={onClose} />
          </I18nextProvider>
        </StrictMode>,
      );
    });

    await waitFor(() => expect(queryByText("カメラを起動中...")).toBeNull());
  });

  test("カメラ切替・手動入力ボタンにaria-labelが設定される（#781）", async () => {
    videoInputDevices = [
      { deviceId: "cam-1", label: "Camera 1" } as MediaDeviceInfo,
      { deviceId: "cam-2", label: "Camera 2" } as MediaDeviceInfo,
    ];
    const onScan = mock(() => undefined);
    const onClose = mock(() => undefined);

    const { getByRole } = await act(async () => {
      return render(
        <I18nextProvider i18n={i18n}>
          <BarcodeScanner onScan={onScan} onClose={onClose} />
        </I18nextProvider>,
      );
    });

    await waitFor(() =>
      expect(getByRole("button", { name: i18n.t("items:scannerSwitchCamera") })).toBeDefined(),
    );
    expect(getByRole("button", { name: i18n.t("items:scannerManualInput") })).toBeDefined();
    expect(getByRole("button", { name: i18n.t("common:close") })).toBeDefined();

    videoInputDevices = [];
  });

  test("ダイアログとしてのrole/aria属性がuseDialogA11y経由で設定される（#1115）", async () => {
    const onScan = mock(() => undefined);
    const onClose = mock(() => undefined);

    const { getByRole } = await act(async () => {
      return render(
        <I18nextProvider i18n={i18n}>
          <BarcodeScanner onScan={onScan} onClose={onClose} />
        </I18nextProvider>,
      );
    });

    const dialog = getByRole("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.getAttribute("aria-labelledby")).toBeTruthy();
  });
});
