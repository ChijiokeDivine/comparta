"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { ShieldAlert, X } from "lucide-react";
import {
  SANCTIONS_MESSAGES,
  type SanctionsBlockCode,
} from "@/lib/sanctions/shared";

/**
 * Blocking error dialog for transfers stopped by sanctions screening.
 * Bottom sheet on mobile, centered modal on desktop.
 */
export default function SanctionsErrorDialog({
  code,
  message,
  onClose,
}: {
  code: SanctionsBlockCode | null;
  message?: string | null;
  onClose: () => void;
}) {
  const open = code !== null;

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    // Capture phase so closing this dialog never also closes a parent modal.
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  const copy = SANCTIONS_MESSAGES[code];
  const body = message?.trim() || copy.message;

  return createPortal(
    <div
      className="fixed inset-0 z-[10000] flex items-end justify-center md:items-center md:p-4"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="sanctions-error-title"
    >
      <button
        type="button"
        aria-label="Close"
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-[#0B1E3F]/40 backdrop-blur-[2px]"
      />
      <div className="relative flex max-h-[82svh] w-full flex-col overflow-hidden rounded-t-3xl border border-[#E5E9F2] bg-white shadow-[0_-20px_60px_-15px_rgba(11,30,63,0.3)] md:max-w-[420px] md:rounded-2xl md:shadow-[0_24px_80px_-20px_rgba(11,30,63,0.35)]">
        <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-[#D8DEE9] md:hidden" />
        <div className="px-5 pb-[max(20px,env(safe-area-inset-bottom))] pt-4 md:px-6 md:pb-5 md:pt-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-50 text-red-600">
                <ShieldAlert size={19} strokeWidth={2} />
              </span>
              <h2
                id="sanctions-error-title"
                className="text-base font-semibold text-[#0B1E3F]"
              >
                {copy.title}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="-mr-1.5 -mt-1 rounded-full p-2 text-[#7C8CA6] transition-colors hover:bg-[#F2F4F8] hover:text-[#0B1E3F]"
            >
              <X size={18} />
            </button>
          </div>

          <p className="mt-3 text-sm leading-relaxed text-[#3E4A6B]">
            {body}
          </p>
          {code === "SANCTIONED" && (
            <p className="mt-2 text-xs leading-relaxed text-[#7C8CA6]">
              No funds were sent. If you believe this is a mistake, contact
              support.
            </p>
          )}

          <button
            type="button"
            onClick={onClose}
            className="mt-5 h-11 w-full rounded-xl bg-[#0B1E3F] text-sm font-semibold text-white transition-colors hover:bg-[#172B4D]"
          >
            Got it
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
