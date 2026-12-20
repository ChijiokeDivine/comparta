// app/(app)/_components/ThemeModal.tsx
"use client";

import { useEffect } from "react";
import { Sun, Moon, Monitor, X } from "lucide-react";
import type { ThemeMode } from "./theme";

export type { ThemeMode } from "./theme";

const OPTIONS: { value: ThemeMode; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
];

export default function ThemeModal({
  open,
  theme,
  onSelect,
  onClose,
}: {
  open: boolean;
  theme: ThemeMode;
  onSelect: (mode: ThemeMode) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} />
      <div className="relative w-full max-w-xs rounded-2xl border border-[#E5E9F2] bg-white p-4 shadow-lg">
        <div className="mb-3 flex items-center justify-between">
          <p className="text-sm font-semibold text-[#0B1E3F]">Theme</p>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-7 w-7 items-center justify-center rounded-full text-[#7C8CA6] hover:bg-[#F2F4F8]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-1">
          {OPTIONS.map((option) => {
            const Icon = option.icon;
            const selected = theme === option.value;
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => {
                  onSelect(option.value);
                  onClose();
                }}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-xs font-medium transition-colors ${
                  selected
                    ? "bg-[#EEF2FF] text-[#2A5CE6]"
                    : "text-[#3E4A6B] hover:bg-[#F2F4F8]"
                }`}
              >
                <Icon className="h-4 w-4" />
                {option.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
