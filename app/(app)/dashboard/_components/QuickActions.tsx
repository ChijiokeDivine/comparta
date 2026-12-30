// app/(app)/dashboard/_components/QuickActions.tsx
"use client";

import Link from "next/link";
import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Contact as ContactsIcon,
  FileText as InvoicesIcon,
  LayoutGrid,
  Link2 as PaymentLinksIcon,
  Plus,
  Plus as CreateWalletIcon,
  ScanLine,
  TrendingUp,
  Wallet as WalletIcon,
  X,
} from "lucide-react";
import DepositModal from "@/app/components/DepositModal";
import { OPEN_SCAN_EVENT } from "@/app/(app)/_components/ScanToPayModal";
import SendTransferModal from "./SendTransferModal";

interface QuickAction {
  href?: string;
  label: string;
  icon: typeof WalletIcon;
  action?: "deposit" | "create-wallet";
  hideOnMobile?: boolean;
}

const BASE_ACTIONS: QuickAction[] = [
  { href: "/wallet/transfer", label: "New transfer", icon: WalletIcon },
  { href: "/invoices/new", label: "New invoice", icon: InvoicesIcon, hideOnMobile: true },
  { href: "/payment-links/new", label: "New payment link", icon: PaymentLinksIcon },
];

interface QuickActionsProps {
  disabled: boolean;
  wallet?: { arcAddress: string; chain?: string | null } | null;
  /** Used by the mobile Send sheet to gate options the same way /wallet/transfer does. */
  bucketCount: number;
  canManage: boolean;
}

interface MobileTileProps {
  label: string;
  icon: typeof WalletIcon;
  href?: string;
  onClick?: () => void;
  disabled?: boolean;
  tabIndex?: number;
}

const MOBILE_TILE_CLASS =
  "flex w-full flex-col items-center justify-center gap-2 rounded-2xl bg-[#FAFAFA] px-1 py-3 text-center transition-transform duration-150 active:scale-[0.97]  ";

function MobileTile({
  label,
  icon: Icon,
  href,
  onClick,
  disabled,
  tabIndex,
}: MobileTileProps) {
  const content = (
    <>
      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F2F4F8]">
        <Icon className="h-[17px] w-[17px] text-[#3E4A6B]" strokeWidth={1.9} />
      </span>
      <span className="w-full truncate text-[11px] font-medium leading-none text-[#0B1E3F]">
        {label}
      </span>
    </>
  );

  if (disabled) {
    return (
      <div
        aria-disabled="true"
        className={`${MOBILE_TILE_CLASS} cursor-not-allowed opacity-45`}
      >
        {content}
      </div>
    );
  }

  if (href) {
    return (
      <Link href={href} tabIndex={tabIndex} className={MOBILE_TILE_CLASS}>
        {content}
      </Link>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      tabIndex={tabIndex}
      className={`${MOBILE_TILE_CLASS} cursor-pointer`}
    >
      {content}
    </button>
  );
}

export default function QuickActions({
  disabled,
  wallet,
  bucketCount,
  canManage,
}: QuickActionsProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [depositOpen, setDepositOpen] = useState(false);
  // Tie the Send sheet to the pathname it was opened on so it can never
  // linger if the route changes underneath it (e.g. browser back/forward
  // restoring dashboard state).
  const [sendOpenPath, setSendOpenPath] = useState<string | null>(null);
  const sendOpen = sendOpenPath !== null && sendOpenPath === pathname;
  const [creatingWallet, setCreatingWallet] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [mobileExpanded, setMobileExpanded] = useState(false);

  // The first action is "New deposit" once a wallet exists, and
  // "Create wallet" before that. Everything else stays the same.
  const actions: QuickAction[] = wallet
    ? [{ label: "New deposit", icon: ArrowDownLeft, action: "deposit" }, ...BASE_ACTIONS]
    : [
        { label: creatingWallet ? "Creating wallet…" : "Create wallet", icon: CreateWalletIcon, action: "create-wallet" },
        ...BASE_ACTIONS,
      ];

  async function handleCreateWallet() {
    if (creatingWallet) return;
    setCreateError(null);
    setCreatingWallet(true);
    try {
      const res = await fetch("/api/wallet", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCreateError(data.error ?? "Could not create wallet");
        return;
      }
      // Re-render the server component with the new wallet prop.
      router.refresh();
    } catch {
      setCreateError("Could not create wallet");
    } finally {
      setCreatingWallet(false);
    }
  }

  function openScan() {
    window.dispatchEvent(new Event(OPEN_SCAN_EVENT));
  }

  // On mobile, Send opens the transfer chooser as a sheet; picking an option
  // takes over with the full /wallet/transfer page for that option.
  const mobilePrimary: {
    label: string;
    icon: typeof WalletIcon;
    href?: string;
    onClick?: () => void;
    disabled: boolean;
  }[] = [
    {
      label: "Send",
      icon: ArrowUpRight,
      onClick: () => setSendOpenPath(pathname),
      disabled,
    },
    {
      label: "Request",
      icon: ArrowDownLeft,
      href: "/payment-links/new",
      disabled,
    },
  ];

  return (
    <>
      {/* Mobile quick actions: 4-up grid with a collapsing "More" reveal */}
      <div className="md:hidden" data-tour="quick-actions">
        <div className="grid grid-cols-4 gap-2.5">
          {mobilePrimary.map((item) => (
            <MobileTile
              key={item.label}
              label={item.label}
              icon={item.icon}
              href={item.href}
              onClick={item.onClick}
              disabled={item.disabled}
            />
          ))}

          <MobileTile
            label={
              wallet
                ? "Add money"
                : creatingWallet
                  ? "Creating…"
                  : "Create wallet"
            }
            icon={Plus}
            onClick={
              wallet
                ? () => setDepositOpen(true)
                : () => void handleCreateWallet()
            }
            disabled={
              disabled || (!wallet && creatingWallet)
            }
          />

          <button
            type="button"
            onClick={() => setMobileExpanded((v) => !v)}
            aria-expanded={mobileExpanded}
            aria-controls="mobile-quick-actions-more"
            aria-label={mobileExpanded ? "Show fewer quick actions" : "Show more quick actions"}
            className={`${MOBILE_TILE_CLASS} cursor-pointer`}
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#eeeeec]">
              {mobileExpanded ? (
                <X className="h-[17px] w-[17px] text-[#3E4A6B]" strokeWidth={1.9} />
              ) : (
                <LayoutGrid className="h-[17px] w-[17px] text-[#3E4A6B]" strokeWidth={1.9} />
              )}
            </span>
            <span className="w-full truncate text-[11px] font-medium leading-none text-[#0B1E3F]">
              {mobileExpanded ? "Less" : "More"}
            </span>
          </button>
        </div>

        <div
          id="mobile-quick-actions-more"
          aria-hidden={!mobileExpanded}
          className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${
            mobileExpanded
              ? "grid-rows-[1fr] opacity-100"
              : "pointer-events-none grid-rows-[0fr] opacity-0"
          }`}
        >
          <div className="overflow-hidden">
            <div
              className={`grid grid-cols-4 gap-2.5 pt-2.5 transition-transform duration-300 ease-out ${
                mobileExpanded ? "translate-y-0" : "-translate-y-1.5"
              }`}
            >
              <MobileTile
                label="Scan"
                icon={ScanLine}
                onClick={openScan}
                tabIndex={mobileExpanded ? undefined : -1}
              />
              <MobileTile
                label="Invoices"
                icon={InvoicesIcon}
                href="/invoices"
                disabled={disabled}
                tabIndex={mobileExpanded ? undefined : -1}
              />
              <MobileTile
                label="Insights"
                icon={TrendingUp}
                href="/insights"
                tabIndex={mobileExpanded ? undefined : -1}
              />
              <MobileTile
                label="Contacts"
                icon={ContactsIcon}
                href="/contacts"
                tabIndex={mobileExpanded ? undefined : -1}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Desktop quick actions (unchanged) */}
      <div className="hidden md:flex md:flex-wrap gap-3" data-tour="quick-actions">
        {actions.map((action, idx) => {
          const Icon = action.icon;
          const isActive = idx === 0 && hoveredIdx === null;
          const isHighlighted = hoveredIdx === idx || isActive;

          const onClick =
            action.action === "deposit"
              ? () => setDepositOpen(true)
              : action.action === "create-wallet"
                ? handleCreateWallet
                : undefined;

          const inner = (
            <>
              <span className="w-9 h-9 rounded-lg flex items-center justify-center">
                <Icon
                  className={`w-3 h-3 ${isHighlighted ? "text-white" : "text-[#333333]"}`}
                />
              </span>
              <span
                className={`text-xs font-semibold ${isHighlighted ? "text-white" : "text-[#0B1E3F]"}`}
              >
                {action.label}
              </span>
            </>
          );

          const baseClass = `flex flex-row items-center justify-center rounded-[12px] border pl-1 pr-5 py-0 md:py-0 text-left transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2A5CE6] w-fit shrink-0 snap-start ${
            action.hideOnMobile ? "hidden md:flex" : ""
          } ${
            isHighlighted
              ? "bg-[#2A5CE6] border-[#2A5CE6]"
              : "bg-white border-[#E5E9F2]"
          }`;

          if (disabled) {
            return (
              <div
                key={action.label}
                title="Temporarily unavailable"
                aria-disabled="true"
                className={`flex flex-row items-center justify-start gap-3 rounded-[12px] border border-[#E5E9F2] bg-white px-4 py-3 text-left opacity-50 cursor-not-allowed w-fit shrink-0 snap-start ${
                  action.hideOnMobile ? "hidden md:flex" : ""
                }`}
              >
                <span className="w-9 h-9 rounded-full flex items-center justify-center shrink-0">
                  <Icon className="w-4 h-4 text-[#7C8CA6]" />
                </span>
                <span className="text-xs font-semibold text-[#3E4A6B]">
                  {action.label}
                </span>
              </div>
            );
          }

          if (action.action) {
            return (
              <button
                key={action.label}
                type="button"
                onClick={onClick}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                className={baseClass}
                disabled={action.action === "create-wallet" ? creatingWallet : !wallet}
                title={
                  action.action === "deposit" && !wallet
                    ? "Create a wallet first"
                    : undefined
                }
              >
                {inner}
              </button>
            );
          }

          return (
            <Link
              key={action.href!}
              href={action.href!}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              className={baseClass}
            >
              {inner}
            </Link>
          );
        })}
      </div>

      {createError && (
        <p className="mt-2 px-4 md:px-0 text-xs text-red-600">{createError}</p>
      )}

      <DepositModal
        open={depositOpen}
        onClose={() => setDepositOpen(false)}
        address={wallet?.arcAddress ?? ""}
        chain={wallet?.chain ?? undefined}
      />

      <SendTransferModal
        open={sendOpen}
        onClose={() => setSendOpenPath(null)}
        disabled={disabled}
        canManage={canManage}
        bucketCount={bucketCount}
      />
    </>
  );
}
