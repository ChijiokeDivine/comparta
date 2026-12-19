// app/(app)/_components/ScanToPayModal.tsx
//
// Mobile-only "Scan to pay" camera scanner (opened from the mobile header).
// Decodes QR frames with jsQR, then strictly allow-lists the payload:
//   • same-origin Comparta payment paths: /pay/<slug> or /invoices/pay/<id>
//   • EVM addresses (plain 0x… or ethereum:0x…) → /wallet/transfer?to=…
// Anything else (external sites, other schemes, arbitrary paths) is rejected.
// Valid codes are never navigated to silently — the user reviews the decoded
// destination and explicitly confirms before leaving the scanner.

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import jsQR from "jsqr";
import {
  QrCode,
  X,
  Loader2,
  RotateCcw,
  SwitchCamera,
  ShieldAlert,
} from "lucide-react";

/** Fired by other UI (e.g. dashboard quick actions) to open the scanner. */
export const OPEN_SCAN_EVENT = "comparta:open-scan";

type ScannerStatus = "starting" | "scanning" | "review" | "error" | "invalid";

type PendingTarget =
  | { kind: "payment"; href: string; path: string }
  | { kind: "address"; href: string; address: string };

type ResolvedPayload = PendingTarget | { error: string };

const MAX_PAYLOAD_LENGTH = 2048;
const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const PAY_PATH_RE = /^\/pay\/([A-Za-z0-9_-]{1,128})$/;
const INVOICE_PAY_PATH_RE = /^\/invoices\/pay\/([A-Za-z0-9_-]{1,64})$/;

function addressTarget(address: string): PendingTarget {
  return {
    kind: "address",
    address,
    href: `/wallet/transfer?to=${address}`,
  };
}

function resolveScannedPayload(raw: string, origin: string): ResolvedPayload {
  const text = raw.trim();
  if (!text) return { error: "That QR code is empty." };
  if (text.length > MAX_PAYLOAD_LENGTH) {
    return { error: "That QR code contains too much data to be a payment code." };
  }

  // Wallet-style URIs: ethereum:0x…@chain?value=…
  if (/^ethereum:/i.test(text)) {
    const body = text.slice("ethereum:".length).split(/[@?]/)[0]?.trim() ?? "";
    if (ADDRESS_RE.test(body)) return addressTarget(body);
    return {
      error: "This Ethereum payment code is malformed or uses an unsupported address.",
    };
  }

  // Plain EVM address.
  if (ADDRESS_RE.test(text)) return addressTarget(text);

  // Same-origin URL or app-relative path.
  let url: URL;
  const isRelative = text.startsWith("/") && !text.startsWith("//");
  if (isRelative) {
    if (text.includes("\\")) {
      return { error: "This QR code isn't a supported Comparta payment code." };
    }
    try {
      url = new URL(text, origin);
    } catch {
      return { error: "This QR code isn't a supported Comparta payment code." };
    }
  } else {
    try {
      url = new URL(text);
    } catch {
      return { error: "This doesn't look like a Comparta payment QR code." };
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return { error: "Only Comparta payment links are supported." };
    }
    if (url.origin !== origin) {
      return {
        error:
          "Blocked: this QR code points to a different website. Only scan Comparta QR codes.",
      };
    }
  }

  if (url.origin !== origin || url.username || url.password) {
    return { error: "This QR code isn't a supported Comparta payment code." };
  }

  const payMatch = PAY_PATH_RE.exec(url.pathname);
  if (payMatch) {
    const href = `/pay/${payMatch[1]}`;
    return { kind: "payment", href, path: href };
  }

  const invoiceMatch = INVOICE_PAY_PATH_RE.exec(url.pathname);
  if (invoiceMatch) {
    const href = `/invoices/pay/${invoiceMatch[1]}`;
    return { kind: "payment", href, path: href };
  }

  if (url.pathname === "/wallet/transfer") {
    const to = url.searchParams.get("to");
    if (to && ADDRESS_RE.test(to)) return addressTarget(to);
  }

  return { error: "This QR code isn't a supported Comparta payment code." };
}

export default function ScanToPayModal({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastScanRef = useRef(0);
  const onCloseRef = useRef(onClose);

  const [status, setStatus] = useState<ScannerStatus>("starting");
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingTarget | null>(null);
  const [facingMode, setFacingMode] = useState<"environment" | "user">(
    "environment"
  );
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // Close if the viewport switches to desktop (scanner is mobile-only).
  useEffect(() => {
    const media = window.matchMedia("(min-width: 768px)");
    const handle = () => {
      if (media.matches) onCloseRef.current();
    };
    handle();
    media.addEventListener("change", handle);
    return () => media.removeEventListener("change", handle);
  }, []);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    const video = videoRef.current;
    if (video) {
      video.pause();
      video.srcObject = null;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    const start = async () => {
      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices?.getUserMedia
      ) {
        setStatus("error");
        setMessage(
          window.isSecureContext
            ? "Camera access isn't available on this device."
            : "Camera scanning requires a secure (HTTPS) connection."
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        });

        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) return;

        video.srcObject = stream;
        await video.play().catch(() => {});
        if (cancelled) return;

        setStatus("scanning");

        const tick = (now: number) => {
          if (cancelled) return;

          if (now - lastScanRef.current >= 160) {
            lastScanRef.current = now;
            const canvas = canvasRef.current;
            if (video.readyState >= video.HAVE_ENOUGH_DATA && canvas) {
              const vw = video.videoWidth;
              const vh = video.videoHeight;
              if (vw > 0 && vh > 0) {
                const maxDim = 640;
                const scale = Math.min(1, maxDim / Math.max(vw, vh));
                canvas.width = Math.max(1, Math.round(vw * scale));
                canvas.height = Math.max(1, Math.round(vh * scale));
                const ctx = canvas.getContext("2d", {
                  willReadFrequently: true,
                });
                if (ctx) {
                  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                  const frame = ctx.getImageData(
                    0,
                    0,
                    canvas.width,
                    canvas.height
                  );
                  const result = jsQR(
                    frame.data,
                    frame.width,
                    frame.height,
                    { inversionAttempts: "dontInvert" }
                  );

                  if (result?.data) {
                    const resolved = resolveScannedPayload(
                      result.data,
                      window.location.origin
                    );
                    stopCamera();
                    if ("error" in resolved) {
                      setMessage(resolved.error);
                      setStatus("invalid");
                    } else {
                      setPending(resolved);
                      setStatus("review");
                    }
                    return;
                  }
                }
              }
            }
          }

          rafRef.current = requestAnimationFrame(tick);
        };

        rafRef.current = requestAnimationFrame(tick);
      } catch (err) {
        if (cancelled) return;
        const name = err instanceof DOMException ? err.name : "";
        if (name === "NotAllowedError" || name === "SecurityError") {
          setMessage(
            "Camera permission was denied. Enable camera access for this site in your browser settings and try again."
          );
        } else if (name === "NotFoundError" || name === "OverconstrainedError") {
          setMessage("No usable camera was found on this device.");
        } else if (name === "NotReadableError") {
          setMessage("The camera is already in use by another app.");
        } else {
          setMessage("Could not start the camera. Please try again.");
        }
        setStatus("error");
      }
    };

    void start();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [facingMode, attempt, stopCamera]);

  const retry = () => {
    setPending(null);
    setMessage(null);
    setStatus("starting");
    setAttempt((n) => n + 1);
  };

  const switchCamera = () => {
    setStatus("starting");
    setFacingMode((m) => (m === "environment" ? "user" : "environment"));
  };

  const confirmPending = () => {
    if (!pending) return;
    const href = pending.href;
    stopCamera();
    onCloseRef.current();
    router.push(href);
  };

  const showOverlay = status === "error" || status === "invalid";

  return (
    <div
      className="fixed inset-0 z-[70] flex flex-col bg-[#0B1E3F] text-white md:hidden"
      role="dialog"
      aria-modal="true"
      aria-label="Scan to pay"
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between px-4 py-4">
        <div className="flex items-center gap-2">
          <QrCode className="h-5 w-5" />
          <h2 className="text-sm font-semibold">Scan to pay</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close scanner"
          className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 transition-colors hover:bg-white/20"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Camera viewport */}
      <div className="relative min-h-0 flex-1 overflow-hidden bg-black">
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          className="absolute inset-0 h-full w-full object-cover"
        />
        <canvas ref={canvasRef} className="hidden" />

        {status === "scanning" && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="relative h-64 w-64 max-h-[70vw] max-w-[70vw] rounded-2xl shadow-[0_0_0_9999px_rgba(11,30,63,0.55)]">
              <span className="absolute left-0 top-0 h-7 w-7 rounded-tl-xl border-l-2 border-t-2 border-white" />
              <span className="absolute right-0 top-0 h-7 w-7 rounded-tr-xl border-r-2 border-t-2 border-white" />
              <span className="absolute bottom-0 left-0 h-7 w-7 rounded-bl-xl border-b-2 border-l-2 border-white" />
              <span className="absolute bottom-0 right-0 h-7 w-7 rounded-br-xl border-b-2 border-r-2 border-white" />
              <span className="absolute inset-x-4 top-1/2 h-px animate-pulse bg-white/80" />
            </div>
          </div>
        )}

        {status === "starting" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0B1E3F]">
            <Loader2 className="h-6 w-6 animate-spin text-white/80" />
            <p className="text-xs text-white/60">Starting camera…</p>
          </div>
        )}

        {status === "review" && pending && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 overflow-y-auto bg-[#0B1E3F] px-6 py-6 text-center">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white/10">
              <ShieldAlert className="h-5 w-5 text-white/80" />
            </span>
            <div>
              <h3 className="text-sm font-semibold">
                {pending.kind === "payment"
                  ? "Confirm payment page"
                  : "Confirm wallet address"}
              </h3>
              <p className="mt-1 text-[11px] text-white/50">
                Review the scanned destination before continuing
              </p>
            </div>

            <div className="w-full max-w-xs rounded-xl border border-white/10 bg-white/5 p-3 text-left">
              <p className="text-[10px] font-medium uppercase tracking-wider text-white/40">
                {pending.kind === "payment" ? "Comparta page" : "Send to address"}
              </p>
              <p className="mt-1 break-all font-mono text-[11px] leading-relaxed text-white/90">
                {pending.kind === "payment" ? pending.path : pending.address}
              </p>
            </div>

            <p className="max-w-xs text-[11px] leading-relaxed text-white/60">
              {pending.kind === "payment"
                ? "Only continue if you trust the QR code you scanned. Scammers can place fake stickers over real ones — verify the recipient on the next screen."
                : "Verify this address carefully. Crypto transfers are irreversible, and QR stickers can be tampered with."}
            </p>

            <div className="flex w-full max-w-xs flex-col gap-2">
              <button
                type="button"
                onClick={confirmPending}
                className="w-full rounded-full bg-white px-4 py-2.5 text-xs font-semibold text-[#0B1E3F] transition-opacity hover:opacity-90"
              >
                {pending.kind === "payment"
                  ? "Continue to payment"
                  : "Continue to transfer"}
              </button>
              <button
                type="button"
                onClick={retry}
                className="w-full rounded-full bg-white/10 px-4 py-2.5 text-xs font-medium text-white/80 transition-colors hover:bg-white/20"
              >
                Scan a different code
              </button>
            </div>
          </div>
        )}

        {showOverlay && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0B1E3F] px-8 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/10">
              <QrCode className="h-5 w-5 text-white/80" />
            </span>
            <p className="max-w-xs text-sm text-white/85">
              {message ?? "Something went wrong while scanning."}
            </p>
            <button
              type="button"
              onClick={retry}
              className="mt-1 inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-xs font-semibold text-[#0B1E3F] transition-opacity hover:opacity-90"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Scan again
            </button>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="flex shrink-0 flex-col items-center gap-3 px-6 pb-8 pt-4 text-center">
        <p className="text-xs text-white/60">
          {status === "review"
            ? "Only Comparta payment codes and wallet addresses are accepted"
            : "Point your camera at a Comparta payment QR code"}
        </p>
        {status === "scanning" && (
          <button
            type="button"
            onClick={switchCamera}
            className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-[11px] font-medium text-white/80 transition-colors hover:bg-white/20"
          >
            <SwitchCamera className="h-3.5 w-3.5" />
            Switch camera
          </button>
        )}
      </div>
    </div>
  );
}
