"use client";

// app/(app)/settings/_components/AvatarEditor.tsx
//
// Lightweight canvas cropper for profile pictures. Lets the user drag to
// reposition, zoom, rotate and reset before saving. Used both for a freshly
// picked file (before upload) and the existing uploaded avatar (after upload).

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
  X,
} from "lucide-react";
import { ButtonSpinner, FormMessage } from "./SettingsUI";

const VIEW = 640;
const OUTPUT = 512;
const MIN_ZOOM = 1;
const MAX_ZOOM = 3;

interface AvatarEditorProps {
  src: string;
  busy?: boolean;
  error?: string | null;
  onCancel: () => void;
  onApply: (blob: Blob) => void | Promise<void>;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not load image."));
    img.src = src;
  });
}

export default function AvatarEditor({
  src,
  busy = false,
  error,
  onCancel,
  onApply,
}: AvatarEditorProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    offsetX: number;
    offsetY: number;
  } | null>(null);

  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [applying, setApplying] = useState(false);

  const disabled = busy || applying;

  useEffect(() => {
    let cancelled = false;
    imgRef.current = null;

    loadImage(src)
      .then((img) => {
        if (cancelled) return;
        imgRef.current = img;
        setLoaded(true);
      })
      .catch(() => {
        if (cancelled) return;
        setLoadError("Could not load this image. Try another file.");
      });

    return () => {
      cancelled = true;
    };
  }, [src]);

  useEffect(() => {
    if (disabled) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onCancel();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [disabled, onCancel]);

  const clampOffset = useCallback(
    (nextX: number, nextY: number, zoomValue: number, rotationValue: number) => {
      const img = imgRef.current;
      if (!img) return { x: nextX, y: nextY };
      const scale =
        (VIEW / Math.min(img.naturalWidth, img.naturalHeight)) * zoomValue;
      const w = img.naturalWidth * scale;
      const h = img.naturalHeight * scale;
      const rad = (rotationValue * Math.PI) / 180;
      const rotatedW = Math.abs(w * Math.cos(rad)) + Math.abs(h * Math.sin(rad));
      const rotatedH = Math.abs(w * Math.sin(rad)) + Math.abs(h * Math.cos(rad));
      const maxX = Math.max(0, (rotatedW - VIEW) / 2);
      const maxY = Math.max(0, (rotatedH - VIEW) / 2);
      return {
        x: Math.max(-maxX, Math.min(maxX, nextX)),
        y: Math.max(-maxY, Math.min(maxY, nextY)),
      };
    },
    []
  );

  useEffect(() => {
    if (!loaded) return;
    const canvas = canvasRef.current;
    const img = imgRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !img || !ctx) return;

    ctx.clearRect(0, 0, VIEW, VIEW);
    ctx.fillStyle = "#0B1E3F";
    ctx.fillRect(0, 0, VIEW, VIEW);

    const scale =
      (VIEW / Math.min(img.naturalWidth, img.naturalHeight)) * zoom;
    ctx.save();
    ctx.translate(VIEW / 2 + offset.x, VIEW / 2 + offset.y);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.scale(scale, scale);
    ctx.drawImage(
      img,
      -img.naturalWidth / 2,
      -img.naturalHeight / 2,
      img.naturalWidth,
      img.naturalHeight
    );
    ctx.restore();

    // Rule-of-thirds guide to make the square crop easier to frame.
    ctx.strokeStyle = "rgba(255,255,255,0.28)";
    ctx.lineWidth = 1.5;
    for (let i = 1; i < 3; i++) {
      const p = (VIEW / 3) * i;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, VIEW);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(VIEW, p);
      ctx.stroke();
    }
  }, [loaded, zoom, rotation, offset]);

  function updateZoom(next: number) {
    if (disabled) return;
    const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
    setZoom(clamped);
    setOffset((prev) =>
      clampOffset(prev.x, prev.y, clamped, rotation)
    );
  }

  function rotate(delta: number) {
    if (disabled) return;
    const nextRotation = rotation + delta;
    setRotation(nextRotation);
    setOffset((prev) =>
      clampOffset(prev.x, prev.y, zoom, nextRotation)
    );
  }

  function reset() {
    if (disabled) return;
    setZoom(1);
    setRotation(0);
    setOffset({ x: 0, y: 0 });
  }

  function onPointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (disabled || !loaded) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      offsetX: offset.x,
      offsetY: offset.y,
    };
  }

  function onPointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const factor = VIEW / (rect.width || 1);
    const nextX = drag.offsetX + (e.clientX - drag.startX) * factor;
    const nextY = drag.offsetY + (e.clientY - drag.startY) * factor;
    setOffset(clampOffset(nextX, nextY, zoom, rotation));
  }

  function onPointerEnd(e: React.PointerEvent<HTMLCanvasElement>) {
    if (dragRef.current?.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  }

  async function handleApply() {
    const img = imgRef.current;
    if (!img || disabled) return;
    setLoadError(null);
    setApplying(true);
    try {
      const out = document.createElement("canvas");
      out.width = OUTPUT;
      out.height = OUTPUT;
      const ctx = out.getContext("2d");
      if (!ctx) throw new Error("Canvas not supported");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, OUTPUT, OUTPUT);

      const ratio = OUTPUT / VIEW;
      const scale =
        (VIEW / Math.min(img.naturalWidth, img.naturalHeight)) * zoom * ratio;
      ctx.save();
      ctx.translate(
        OUTPUT / 2 + offset.x * ratio,
        OUTPUT / 2 + offset.y * ratio
      );
      ctx.rotate((rotation * Math.PI) / 180);
      ctx.scale(scale, scale);
      ctx.drawImage(
        img,
        -img.naturalWidth / 2,
        -img.naturalHeight / 2,
        img.naturalWidth,
        img.naturalHeight
      );
      ctx.restore();

      const blob = await new Promise<Blob>((resolve, reject) => {
        out.toBlob(
          (result) =>
            result ? resolve(result) : reject(new Error("Could not export image")),
          "image/jpeg",
          0.9
        );
      });
      await onApply(blob);
    } catch {
      setLoadError("Could not prepare this image. Try another file.");
    } finally {
      setApplying(false);
    }
  }

  const shownError = loadError || error;

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[10000] flex items-end justify-center sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="avatar-editor-title"
    >
      <button
        type="button"
        aria-label="Close photo editor"
        onClick={onCancel}
        disabled={disabled}
        tabIndex={-1}
        className="absolute inset-0 cursor-default bg-[#0B1E3F]/50 backdrop-blur-[2px] animate-[fadeIn_.15s_ease]"
      />

      <div className="relative max-h-[92dvh] w-full max-w-[420px] overflow-y-auto overscroll-contain rounded-t-2xl bg-white shadow-[0_24px_80px_-20px_rgba(11,30,63,0.35)] animate-[sheetUp_.22s_cubic-bezier(0.22,1,0.36,1)] sm:rounded-2xl sm:animate-[popIn_.18s_ease]">
        <div
          aria-hidden="true"
          className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-[#E5E9F2] sm:hidden"
        />

        <div className="flex items-start justify-between gap-3 px-5 pt-4 sm:px-6 sm:pt-6">
          <div>
            <h2
              id="avatar-editor-title"
              className="text-base font-semibold text-[#0B1E3F]"
            >
              Edit photo
            </h2>
            <p className="mt-0.5 text-xs text-[#7C8CA6]">
              Drag to reposition, zoom, or rotate.
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={disabled}
            aria-label="Close"
            className="-mr-1 rounded-full p-2 text-[#7C8CA6] transition-colors hover:bg-[#FAF9F6] hover:text-[#0B1E3F] disabled:opacity-50"
          >
            <X size={18} />
          </button>
        </div>

        <div className="space-y-4 px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-5 sm:px-6 sm:pb-6">
          <div className="mx-auto aspect-square w-full max-w-[320px] overflow-hidden rounded-2xl border border-[#E5E9F2] bg-[#0B1E3F]">
            {!loaded && !loadError ? (
              <div className="flex h-full w-full items-center justify-center text-xs text-white/70">
                Loading image…
              </div>
            ) : null}
            <canvas
              ref={canvasRef}
              width={VIEW}
              height={VIEW}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerEnd}
              onPointerCancel={onPointerEnd}
              className={`h-full w-full touch-none select-none ${
                loaded ? "cursor-grab active:cursor-grabbing" : "hidden"
              }`}
            />
          </div>

          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => updateZoom(zoom - 0.1)}
                disabled={disabled || !loaded || zoom <= MIN_ZOOM}
                aria-label="Zoom out"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#E5E9F2] text-[#3E4A6B] transition-colors hover:bg-[#F7F8FB] disabled:opacity-40"
              >
                <Minus size={15} />
              </button>
              <input
                type="range"
                min={MIN_ZOOM}
                max={MAX_ZOOM}
                step={0.01}
                value={zoom}
                onChange={(e) => updateZoom(Number(e.target.value))}
                disabled={disabled || !loaded}
                aria-label="Zoom"
                className="h-1.5 min-w-0 flex-1 accent-[#2A5CE6]"
              />
              <button
                type="button"
                onClick={() => updateZoom(zoom + 0.1)}
                disabled={disabled || !loaded || zoom >= MAX_ZOOM}
                aria-label="Zoom in"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#E5E9F2] text-[#3E4A6B] transition-colors hover:bg-[#F7F8FB] disabled:opacity-40"
              >
                <Plus size={15} />
              </button>
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => rotate(-90)}
                  disabled={disabled || !loaded}
                  aria-label="Rotate left"
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E5E9F2] px-3 text-xs font-medium text-[#3E4A6B] transition-colors hover:bg-[#F7F8FB] disabled:opacity-40"
                >
                  <RotateCcw size={14} />
                  Rotate
                </button>
                <button
                  type="button"
                  onClick={() => rotate(90)}
                  disabled={disabled || !loaded}
                  aria-label="Rotate right"
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E5E9F2] text-[#3E4A6B] transition-colors hover:bg-[#F7F8FB] disabled:opacity-40"
                >
                  <RotateCw size={14} />
                </button>
              </div>
              <button
                type="button"
                onClick={reset}
                disabled={disabled || !loaded}
                className="h-9 rounded-lg px-2.5 text-xs font-medium text-[#7C8CA6] transition-colors hover:text-[#0B1E3F] disabled:opacity-40"
              >
                Reset
              </button>
            </div>
          </div>

          {shownError ? <FormMessage tone="error">{shownError}</FormMessage> : null}

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onCancel}
              disabled={disabled || busy}
              className="btn-3d btn-3d--sm btn-3d--neutral flex-1"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleApply}
              disabled={disabled || !loaded}
              className="btn-3d btn-3d--sm flex-1"
              style={{
                "--btn-bg": "#2A5CE6",
                "--btn-bg-hover": "#2450d1",
                "--btn-edge": "#1A3FA8",
                "--btn-edge-hover": "#17358f",
                color: "#ffffff",
              } as React.CSSProperties}
            >
              {busy || applying ? (
                <>
                  <ButtonSpinner />
                  Saving…
                </>
              ) : (
                <>
                  <Check size={15} />
                  Save photo
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      <style>{`
        @keyframes fadeIn { from { opacity: 0 } to { opacity: 1 } }
        @keyframes popIn {
          from { opacity: 0; transform: translateY(6px) scale(.98) }
          to   { opacity: 1; transform: translateY(0)   scale(1) }
        }
        @keyframes sheetUp {
          from { opacity: 0; transform: translateY(100%) }
          to   { opacity: 1; transform: translateY(0) }
        }
      `}</style>
    </div>,
    document.body
  );
}
