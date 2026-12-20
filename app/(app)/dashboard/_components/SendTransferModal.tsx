// app/(app)/dashboard/_components/SendTransferModal.tsx
//
// Mobile-only bottom sheet for the dashboard "Send" quick action.
// Shows the first step of /wallet/transfer ("What are you moving?") as a
// modal. Picking an option closes the sheet and navigates to the full
// /wallet/transfer?type=… page for that option.
"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import TransferTypeOptions, {
  type TransferType,
} from "@/app/(app)/wallet/transfer/_components/TransferTypeOptions";
import { useFeedback } from "@/app/(app)/_components/FeedbackProvider";

// Hydration-safe "are we on the client yet?" flag (same pattern as
// DepositModal). The portal renders null on the server, then flips to true
// after hydration.
const emptySubscribe = () => () => {};

export default function SendTransferModal({
  open,
  onClose,
  disabled,
  canManage,
  bucketCount,
}: {
  open: boolean;
  onClose: () => void;
  disabled: boolean;
  canManage: boolean;
  bucketCount: number;
}) {
  const router = useRouter();
  const { cue } = useFeedback();
  const mounted = useSyncExternalStore(emptySubscribe, () => true, () => false);

  const handleClose = useCallback(() => {
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!open) return;

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") handleClose();
    };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";

    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, handleClose]);

  // The sheet is mobile-only. If the viewport grows into the desktop layout
  // (e.g. rotating a tablet), dismiss it.
  useEffect(() => {
    if (!open) return;
    const media = window.matchMedia("(min-width: 768px)");
    const onChange = () => {
      if (media.matches) handleClose();
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [open, handleClose]);

  function choose(type: TransferType) {
    cue("next");
    handleClose();
    router.push(`/wallet/transfer?type=${type}`);
  }

  if (!open || !mounted) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-end justify-center md:hidden"
      role="dialog"
      aria-modal="true"
      aria-labelledby="send-transfer-title"
    >
      <button
        aria-label="Close send modal"
        tabIndex={-1}
        onClick={handleClose}
        className="absolute inset-0 bg-[#0B1E3F]/50 backdrop-blur-[2px] animate-[fadeIn_.15s_ease]"
      />

      <div className="relative flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-[0_-20px_60px_-15px_rgba(11,30,63,0.3)] animate-[sheetUp_.24s_cubic-bezier(0.22,1,0.36,1)]">
        <div
          aria-hidden="true"
          className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-[#D8DEE9]"
        />

        <div className="flex shrink-0 items-start justify-between gap-3 px-5 pb-3 pt-3">
          <div className="min-w-0">
            <h2
              id="send-transfer-title"
              className="text-lg font-semibold text-[#0B1E3F]"
            >
              Send
            </h2>
            <p className="mt-0.5 text-xs text-[#7C8CA6]">
              What are you moving?
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close"
            className="-mr-1.5 -mt-1 shrink-0 rounded-full p-2 text-[#7C8CA6] transition-colors hover:bg-[#F2F4F8] hover:text-[#0B1E3F]"
          >
            <X size={18} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          <TransferTypeOptions
            bucketCount={bucketCount}
            canManage={canManage}
            disabled={disabled}
            onChoose={choose}
          />
        </div>
      </div>

      <style>{`
        @keyframes fadeIn { from { opacity: 0 } to { opacity: 1 } }
        @keyframes sheetUp {
          from { opacity: 0; transform: translateY(100%) }
          to   { opacity: 1; transform: translateY(0) }
        }
      `}</style>
    </div>,
    document.body
  );
}
