import { BrowserMultiFormatReader, type IScannerControls } from "@zxing/browser";
import { NotFoundException } from "@zxing/library";
import { Camera, Keyboard, SwitchCamera, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDialogA11y } from "@/hooks/useDialogA11y";

interface BarcodeScannerProps {
  onScan: (barcode: string) => void;
  onClose: () => void;
}

const SCAN_TIMEOUT_MS = 30_000;

export const BarcodeScanner = ({ onScan, onClose }: BarcodeScannerProps) => {
  const { t } = useTranslation("items");
  const { t: tCommon } = useTranslation("common");
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const isMountedRef = useRef(true);
  const hasScannedRef = useRef(false);
  const scanTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(true);
  const [showManual, setShowManual] = useState(false);
  const [manualValue, setManualValue] = useState("");
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceIndex, setDeviceIndex] = useState(0);
  // 連続読み取り失敗（30秒超）でリトライ/キャンセル導線を表示する（#454）
  const [scanTimedOut, setScanTimedOut] = useState(false);
  const titleId = useId();
  // 親が描画のたびに新しい onScan を渡しても、カメラを起動し直さない（#1522）。
  const onScanRef = useRef(onScan);
  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);
  const containerRef = useDialogA11y<HTMLDivElement>({ open: true, onClose });

  const clearScanTimeout = () => {
    if (scanTimeoutRef.current) {
      clearTimeout(scanTimeoutRef.current);
      scanTimeoutRef.current = null;
    }
  };

  const startScanning = useCallback(
    async (deviceId?: string) => {
      controlsRef.current?.stop();
      hasScannedRef.current = false;
      clearScanTimeout();
      setError(null);
      setScanTimedOut(false);
      setIsStarting(true);
      try {
        const reader = new BrowserMultiFormatReader();
        if (!videoRef.current) {
          setIsStarting(false);
          return;
        }
        const controls = await reader.decodeFromVideoDevice(
          deviceId,
          videoRef.current,
          (result, err) => {
            if (result && !hasScannedRef.current) {
              hasScannedRef.current = true;
              controlsRef.current?.stop();
              clearScanTimeout();
              onScanRef.current(result.getText());
            }
            if (err && !(err instanceof NotFoundException)) {
              // ignore NotFoundException (no barcode in frame yet)
            }
          },
        );
        if (!isMountedRef.current) {
          controls.stop();
          return;
        }
        controlsRef.current = controls;
        setIsStarting(false);
        scanTimeoutRef.current = setTimeout(() => {
          setScanTimedOut(true);
        }, SCAN_TIMEOUT_MS);
      } catch (err) {
        setError(err instanceof Error ? err.message : t("scannerCameraAccessDenied"));
        setIsStarting(false);
      }
    },
    [t],
  );

  useEffect(() => {
    let cancelled = false;
    isMountedRef.current = true;

    const init = async () => {
      try {
        const videoInputDevices = await BrowserMultiFormatReader.listVideoInputDevices();
        if (cancelled) return;

        setDevices(videoInputDevices);

        const rearIdx = videoInputDevices.findIndex((d) => {
          const label = d.label.toLowerCase();
          return (
            label.includes("back") ||
            label.includes("rear") ||
            label.includes("environment") ||
            label.includes("背面")
          );
        });
        const idx = rearIdx >= 0 ? rearIdx : 0;
        setDeviceIndex(idx);

        // ラベルで背面カメラが特定できない場合は deviceId=undefined で渡す。
        // zxing は deviceId が undefined のとき facingMode:"environment" を使うため
        // 背面カメラが自動選択される。
        const deviceId = rearIdx >= 0 ? videoInputDevices[rearIdx]?.deviceId : undefined;
        await startScanning(deviceId);

        if (rearIdx < 0 && !cancelled) {
          // Re-enumerate after permission is granted — labels are now populated.
          const freshDevices = await BrowserMultiFormatReader.listVideoInputDevices();
          if (!cancelled) {
            setDevices(freshDevices);
            const freshRearIdx = freshDevices.findIndex((d) => {
              const label = d.label.toLowerCase();
              return (
                label.includes("back") ||
                label.includes("rear") ||
                label.includes("environment") ||
                label.includes("背面")
              );
            });
            setDeviceIndex(freshRearIdx >= 0 ? freshRearIdx : 0);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : t("scannerCameraAccessDenied"));
          setIsStarting(false);
        }
      }
    };

    void init();

    return () => {
      cancelled = true;
      isMountedRef.current = false;
      controlsRef.current?.stop();
      if (scanTimeoutRef.current) clearTimeout(scanTimeoutRef.current);
    };
  }, [startScanning, t]);

  const handleSwitchCamera = () => {
    if (devices.length <= 1) return;
    const nextIndex = (deviceIndex + 1) % devices.length;
    setDeviceIndex(nextIndex);
    void startScanning(devices[nextIndex]?.deviceId);
  };

  const handleRetry = () => {
    void startScanning(devices[deviceIndex]?.deviceId);
  };

  const handleManualSubmit = () => {
    const code = manualValue.trim();
    if (code) onScan(code);
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black lg:items-center lg:justify-center lg:bg-black/70">
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="flex h-full flex-col bg-black lg:h-[580px] lg:w-[480px] lg:overflow-hidden lg:rounded-xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4">
          <div className="flex items-center gap-2 text-white">
            <Camera className="h-5 w-5" />
            <span id={titleId} className="font-medium">
              {t("scanBarcode")}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {devices.length > 1 && (
              <Button
                variant="ghost"
                size="icon"
                onClick={handleSwitchCamera}
                // 起動中に切り替えると、先に頼んだカメラが止まらずに残る
                disabled={isStarting}
                className="text-white hover:bg-white/20"
                title={t("scannerSwitchCamera")}
                aria-label={t("scannerSwitchCamera")}
              >
                <SwitchCamera className="h-5 w-5" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setShowManual((v) => !v)}
              className="text-white hover:bg-white/20"
              title={t("scannerManualInput")}
              aria-label={t("scannerManualInput")}
            >
              <Keyboard className="h-5 w-5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={onClose}
              className="text-white hover:bg-white/20"
              aria-label={tCommon("close")}
            >
              <X className="h-5 w-5" />
            </Button>
          </div>
        </div>

        {/* Camera / error area */}
        <div className="relative flex-1">
          <video
            ref={videoRef}
            className={`h-full w-full object-cover ${error ? "opacity-0" : ""}`}
            muted
            playsInline
          />
          {error ? (
            <div className="absolute inset-0 flex items-center justify-center p-8 text-center text-white">
              <div>
                <p className="text-lg font-medium">{t("scannerError")}</p>
                <p className="mt-2 text-sm text-white/70">{error}</p>
                <div className="mt-4 flex justify-center gap-4">
                  <Button onClick={handleRetry} variant="outline">
                    {t("scannerRetry")}
                  </Button>
                  <Button onClick={onClose} variant="ghost" className="text-white">
                    {t("common:cancel")}
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <>
              {isStarting && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/50">
                  <span className="text-white">{t("scannerStarting")}</span>
                </div>
              )}
              {/* Scanning frame overlay */}
              <div className="absolute inset-0 flex items-center justify-center">
                <div className="relative h-48 w-72">
                  <div className="absolute left-0 top-0 h-8 w-8 border-l-4 border-t-4 border-white" />
                  <div className="absolute right-0 top-0 h-8 w-8 border-r-4 border-t-4 border-white" />
                  <div className="absolute bottom-0 left-0 h-8 w-8 border-b-4 border-l-4 border-white" />
                  <div className="absolute bottom-0 right-0 h-8 w-8 border-b-4 border-r-4 border-white" />
                </div>
              </div>
              {/* 30秒間読み取り成功しない場合のリトライ/キャンセル導線（#454） */}
              {scanTimedOut && !showManual && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/70 p-8 text-center text-white">
                  <div>
                    <p className="text-lg font-medium">{t("scannerTimeout")}</p>
                    <p className="mt-2 text-sm text-white/70">{t("scannerTimeoutHint")}</p>
                    <div className="mt-4 flex flex-wrap justify-center gap-4">
                      <Button onClick={handleRetry} variant="outline">
                        {t("scannerRetry")}
                      </Button>
                      <Button onClick={() => setShowManual(true)} variant="outline">
                        {t("scannerManualInput")}
                      </Button>
                      <Button onClick={onClose} variant="ghost" className="text-white">
                        {t("common:cancel")}
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Manual input fallback */}
        {showManual && (
          <div className="bg-black/80 p-4">
            <p className="mb-2 text-sm text-white/70">{t("scannerManualInput")}</p>
            <div className="flex gap-2">
              <Input
                value={manualValue}
                onChange={(e) => setManualValue(e.target.value)}
                placeholder={t("scannerManualPlaceholder")}
                className="bg-white/10 text-white placeholder:text-white/70"
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleManualSubmit();
                }}
                autoFocus
              />
              <Button onClick={handleManualSubmit} disabled={!manualValue.trim()}>
                {t("common:confirm")}
              </Button>
            </div>
          </div>
        )}

        {!showManual && !error && (
          <div className="p-4 text-center text-sm text-white/70">{t("scannerHint")}</div>
        )}
      </div>
    </div>
  );
};
