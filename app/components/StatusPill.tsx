// app/(app)/_components/StatusPill.tsx
//
// Generic small status/type pill. Colors are chosen per literal enum
// value so every page renders the EXACT string the DB stores (per the
// build spec) with a consistent visual language across the app.

const STYLES: Record<string, string> = {
  // InvoiceStatus
  SENT: "bg-blue-50 text-blue-700 border-blue-200",
  VIEWED: "bg-indigo-50 text-indigo-700 border-indigo-200",
  PAID: "bg-emerald-50 text-emerald-700 border-emerald-200",
  OVERDUE: "bg-red-50 text-red-700 border-red-200",
  VOID: "bg-[#F2F4F8] text-[#7C8CA6] border-[#E5E9F2]",
  // PaymentLinkStatus
  PAUSED: "bg-amber-50 text-amber-700 border-amber-200",
  EXPIRED: "bg-[#F2F4F8] text-[#7C8CA6] border-[#E5E9F2]",
  // OnchainTxStatus
  PENDING: "bg-amber-50 text-amber-700 border-amber-200",
  CONFIRMED: "bg-emerald-50 text-emerald-700 border-emerald-200",
  FAILED: "bg-red-50 text-red-700 border-red-200",
  // LedgerAccountType
  OPERATING: "bg-[#FAF9F6] text-[#000] border-[#fff]",
  RESERVE: "bg-[#FAF9F6] text-[#000] border-[#fff]",
  PAYROLL: "bg-[#FAF9F6] text-[#000] border-[#fff]",
  SAVINGS: "bg-[#FAF9F6] text-[#000] border-[#fff]",
  CUSTOM: "bg-[#FAF9F6] text-[#000] border-[#fff]",
  // PayrollRunStatus (PENDING/FAILED reuse the entries above)
  DRAFT: "bg-[#F2F4F8] text-[#3E4A6B] border-[#E5E9F2]",
  PENDING_APPROVAL: "bg-amber-50 text-amber-700 border-amber-200",
  PROCESSING: "bg-blue-50 text-blue-700 border-blue-200",
  COMPLETED: "bg-emerald-50 text-emerald-700 border-emerald-200",
  // PajOrderStatus
  INIT: "bg-amber-50 text-amber-700 border-amber-200",
  ERROR: "bg-red-50 text-red-700 border-red-200",
  // RecurringTransferStatus / RecurringTransferExecutionStatus
  // (PAUSED reuses the entry above)
  CANCELLED: "bg-[#F2F4F8] text-[#7C8CA6] border-[#E5E9F2]",
  SUCCESS: "bg-emerald-50 text-emerald-700 border-emerald-200",
  FAILED_INSUFFICIENT_FUNDS: "bg-red-50 text-red-700 border-red-200",
  FAILED_OTHER: "bg-red-50 text-red-700 border-red-200",
  // generic fallback tones
  ACTIVE: "bg-emerald-50 text-emerald-700 border-emerald-200",
  ARCHIVED: "bg-[#F2F4F8] text-[#7C8CA6] border-[#E5E9F2]",
};

export function StatusPill({ value, label }: { value: string; label?: string }) {
  const style = STYLES[value] ?? "bg-[#F2F4F8] text-[#3E4A6B] border-[#E5E9F2]";
  return (
    <span className={`md:inline-flex items-center rounded-full border px-2.5 py-1 hidden  text-[10px] font-semibold ${style}`}>
      {label ?? value}
    </span>
  );
}