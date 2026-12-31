// app/(app)/wallet/transfer/_components/TransferTypeOptions.tsx
//
// The first screen of the transfer flow ("What are you moving?").
// Shared between the full /wallet/transfer page and the mobile
// Send bottom-sheet on the dashboard so both stay in sync.
"use client";

import {
  ArrowRight,
  ArrowRightLeft,
  Landmark,
  Repeat,
  Send,
} from "lucide-react";
import { IS_MAINNET } from "@/lib/config/clientChains";

export type TransferType = "wallet" | "bucket" | "recurring" | "bank";

export default function TransferTypeOptions({
  bucketCount,
  canManage,
  disabled,
  onChoose,
}: {
  bucketCount: number;
  canManage: boolean;
  disabled?: boolean;
  onChoose: (type: TransferType) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Option
        title="To someone"
        subtitle="@username or wallet address"
        icon={<Send size={19} strokeWidth={1.9} />}
        accent="blue"
        onClick={() => onChoose("wallet")}
        disabled={disabled}
      />
      <Option
        title="Between buckets"
        subtitle="Instant, free, internal"
        icon={<ArrowRightLeft size={19} strokeWidth={1.9} />}
        accent="emerald"
        onClick={() => onChoose("bucket")}
        disabled={disabled || bucketCount < 2}
        hint={bucketCount < 2 ? "Create a second bucket first" : undefined}
      />
      {canManage && (
        <Option
          title="On a schedule"
          subtitle="Repeating transfer"
          icon={<Repeat size={19} strokeWidth={1.9} />}
          accent="violet"
          onClick={() => onChoose("recurring")}
          disabled={disabled}
        />
      )}
      {IS_MAINNET && (
        <Option
          title="To a Nigerian bank"
          subtitle="Cash out to naira"
          icon={<Landmark size={19} strokeWidth={1.9} />}
          accent="sky"
          onClick={() => onChoose("bank")}
          disabled={disabled}
        />
      )}
    </div>
  );
}

const ACCENTS = {
  blue: "bg-[#EEF2FF] text-[#2A5CE6]",
  emerald: "bg-emerald-50 text-emerald-700",
  violet: "bg-violet-50 text-violet-600",
  sky: "bg-sky-50 text-sky-600",
} as const;

function Option({
  title,
  subtitle,
  icon,
  accent,
  onClick,
  disabled,
  hint,
}: {
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  accent: keyof typeof ACCENTS;
  onClick: () => void;
  disabled?: boolean;
  hint?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="group flex min-h-[156px] w-full flex-col rounded-2xl border border-[#E5E9F2] bg-white p-5 text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-[#C7D6F5] hover:bg-[#FAFBFE] hover:shadow-[0_14px_34px_-22px_rgba(11,30,63,0.32)] active:translate-y-0 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0 disabled:hover:border-[#E5E9F2] disabled:hover:bg-white disabled:hover:shadow-none"
    >
      <span className="flex w-full items-center justify-between gap-3">
        <span
          className={`flex h-11 w-11 items-center justify-center rounded-2xl ${ACCENTS[accent]}`}
        >
          {icon}
        </span>
        <span className="flex h-8 w-8 items-center justify-center rounded-full border border-[#E5E9F2] text-[#A0AEC0] transition-all duration-200 group-hover:border-[#2A5CE6] group-hover:bg-[#2A5CE6] group-hover:text-white">
          <ArrowRight size={14} />
        </span>
      </span>
      <span className="mt-6 block text-[15px] font-semibold tracking-[-0.01em] text-[#0B1E3F]">
        {title}
      </span>
      <span className="mt-1 block text-xs leading-relaxed text-[#7C8CA6]">
        {hint ?? subtitle}
      </span>
    </button>
  );
}
