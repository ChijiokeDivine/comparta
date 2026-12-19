// app/(app)/settings/_components/SettingsUI.tsx
//
// Shared presentational primitives for the settings pages. Kept intentionally
// quiet: whitespace and type do the separating, not borders or colored fills.

import type { CSSProperties, ReactNode } from "react";
import { Loader2 } from "lucide-react";

export const settingsInputClass =
  "w-full min-w-0 rounded-lg border border-[#E5E9F2] bg-white px-4 py-2.5 text-base text-[#0B1E3F] outline-none transition-colors placeholder:text-[#A0AEC0] focus:border-[#0B1E3F] disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm";

export const settingsSelectClass = `${settingsInputClass} appearance-none pr-10`;

export const primaryButtonClass = "btn-3d btn-3d--sm";
export const secondaryButtonClass = "btn-3d btn-3d--sm btn-3d--neutral";

export const btn3dPrimaryStyle = {
  "--btn-bg": "#2A5CE6",
  "--btn-bg-hover": "#2450d1",
  "--btn-edge": "#1A3FA8",
  "--btn-edge-hover": "#17358f",
  color: "#ffffff",
} as CSSProperties;

export function SettingsPageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <header className="mb-8 flex flex-col gap-3 border-b border-[#E5E9F2] pb-6 sm:mb-12 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:pb-7">
      <div className="min-w-0">
        <h1 className="text-lg font-semibold tracking-[-0.01em] text-[#0B1E3F] sm:text-xl">
          {title}
        </h1>
        {description ? (
          <p className="mt-2 max-w-md text-sm leading-relaxed text-[#7C8CA6]">
            {description}
          </p>
        ) : null}
      </div>
      {action ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {action}
        </div>
      ) : null}
    </header>
  );
}

export function SettingsStack({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`space-y-8 sm:space-y-11 ${className}`}>{children}</div>
  );
}

export function SettingsSection({
  title,
  description,
  action,
  children,
  className = "",
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`min-w-0 border-b border-[#E5E9F2] pb-8 last:border-b-0 last:pb-0 sm:pb-10 ${className}`}
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-[#0B1E3F]">{title}</h2>
          {description ? (
            <p className="mt-1.5 max-w-[52ch] text-xs leading-relaxed text-[#7C8CA6]">
              {description}
            </p>
          ) : null}
        </div>
        {action ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2">{action}</div>
        ) : null}
      </div>
      {children != null ? <div className="mt-4 min-w-0 sm:mt-5">{children}</div> : null}
    </section>
  );
}

export function SettingsField({
  htmlFor,
  label,
  hint,
  children,
  className = "",
}: {
  htmlFor?: string;
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <label
        htmlFor={htmlFor}
        className="mb-2 block text-[13px] font-medium text-[#3E4A6B]"
      >
        {label}
      </label>
      {children}
      {hint ? (
        <p className="mt-2 text-xs leading-relaxed text-[#7C8CA6]">{hint}</p>
      ) : null}
    </div>
  );
}

export function FormMessage({
  tone = "neutral",
  children,
}: {
  tone?: "error" | "success" | "neutral";
  children?: ReactNode;
}) {
  if (!children) return null;

  const color =
    tone === "error"
      ? "text-red-600"
      : tone === "success"
        ? "text-emerald-600"
        : "text-[#7C8CA6]";

  return (
    <p
      role={tone === "error" ? "alert" : "status"}
      className={`text-[13px] font-medium leading-relaxed ${color}`}
    >
      {children}
    </p>
  );
}

export function ButtonSpinner() {
  return <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />;
}

const STATUS_CHIP_TONES = {
  success: "bg-emerald-50 text-emerald-700",
  warning: "bg-amber-50 text-amber-700",
  danger: "bg-red-50 text-red-700",
  info: "bg-[#F2F4F8] text-[#0B1E3F]",
  neutral: "bg-[#F2F4F8] text-[#3E4A6B]",
} as const;

export function StatusChip({
  tone = "neutral",
  children,
}: {
  tone?: keyof typeof STATUS_CHIP_TONES;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium leading-none ${STATUS_CHIP_TONES[tone]}`}
    >
      {children}
    </span>
  );
}

export function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onChange}
      className="flex w-full items-center justify-between gap-4 py-3.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B1E3F] sm:gap-6"
    >
      <span className="min-w-0">
        <span className="block text-sm text-[#0B1E3F]">{label}</span>
        {description ? (
          <span className="mt-0.5 block text-xs leading-relaxed text-[#7C8CA6]">
            {description}
          </span>
        ) : null}
      </span>
      <span
        aria-hidden="true"
        className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
          checked ? "bg-[#0B1E3F]" : "bg-[#D8DEE9]"
        }`}
      >
        <span
          className={`absolute top-0.5 h-4 w-4 rounded-full bg-[#FFFFFF] shadow-sm transition-all ${
            checked ? "left-[18px]" : "left-0.5"
          }`}
        />
      </span>
    </button>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-lg bg-[#E5E9F2] ${className}`}
    />
  );
}
