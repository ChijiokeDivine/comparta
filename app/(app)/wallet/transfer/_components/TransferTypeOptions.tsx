// app/(app)/wallet/transfer/_components/TransferTypeOptions.tsx
//
// The first screen of the transfer flow ("What are you moving?").
// Shared between the full /wallet/transfer page and the mobile
// Send bottom-sheet on the dashboard so both stay in sync.
"use client";

import {
  ArrowRightLeft,
  ChevronRight,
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
    <div className="divide-y divide-[#F2F4F8] overflow-hidden rounded-2xl border border-[#E5E9F2] bg-white">
      <Option
        title="To someone"
        subtitle="@username, wallet address, or email"
        icon={<Send size={17} strokeWidth={1.8} />}
        onClick={() => onChoose("wallet")}
        disabled={disabled}
      />
      <Option
        title="Between buckets"
        subtitle="Instant, free, internal"
        icon={<ArrowRightLeft size={17} strokeWidth={1.8} />}
        onClick={() => onChoose("bucket")}
        disabled={disabled || bucketCount < 2}
        hint={bucketCount < 2 ? "Create a second bucket first" : undefined}
      />
      {canManage && (
        <Option
          title="On a schedule"
          subtitle="Repeating transfer"
          icon={<Repeat size={17} strokeWidth={1.8} />}
          onClick={() => onChoose("recurring")}
          disabled={disabled}
        />
      )}
      {IS_MAINNET && (
        <Option
          title="To a Nigerian bank"
          subtitle="Cash out to naira"
          icon={<Landmark size={17} strokeWidth={1.8} />}
          onClick={() => onChoose("bank")}
          disabled={disabled}
        />
      )}
    </div>
  );
}

function Option({
  title,
  subtitle,
  icon,
  onClick,
  disabled,
  hint,
}: {
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  hint?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex w-full items-center gap-3 px-5 py-4 text-left transition-colors hover:bg-[#F7F8FB] disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent"
    >
      <span className="shrink-0 text-[#7C8CA6]">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-[#0B1E3F]">
          {title}
        </span>
        <span className="mt-0.5 block truncate text-xs text-[#7C8CA6]">
          {hint ?? subtitle}
        </span>
      </span>
      <ChevronRight size={16} className="shrink-0 text-[#C4CDDB]" />
    </button>
  );
}
