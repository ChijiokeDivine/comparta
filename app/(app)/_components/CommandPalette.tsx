// app/(app)/_components/CommandPalette.tsx
"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useRouter } from "next/navigation";
import { usePathname } from "next/navigation";
import {
  Search as SearchIcon,
  ArrowUpRight as ArrowUpRightIcon,
  X as CloseIcon,
} from "lucide-react";
import type { ComponentType } from "react";
import {
  LayoutDashboard as DashboardIcon,
  Wallet as WalletIcon,
  Layers as BucketsIcon,
  NotebookTabs as ContactsIcon,
  FileSpreadsheet as InvoicesIcon,
  Link2 as PaymentLinksIcon,
  HandCoins as PayrollIcon,
  PiggyBank as SavingsIcon,
  PieChart as AllocationIcon,
  Repeat as RecurringIcon,
  TrendingUp as InsightsIcon,
  SquarePlus as PlusSquareIcon,
  Settings as SettingsIcon,
  History as HistoryIcon,
  Send as SendIcon,
  Landmark as LandmarkIcon,
  FileText as FileIcon,
  Users as UsersIcon,
} from "lucide-react";

interface SearchItem {
  id: string;
  title: string;
  subtitle: string;
  href: string;
  group: string;
  Icon: ComponentType<{ className?: string }>;
  keywords: string[];
}

const SEARCH_INDEX: SearchItem[] = [
  {
    id: "dashboard",
    title: "Dashboard",
    subtitle: "Overview, balances, KPIs, activity",
    href: "/dashboard",
    group: "Pages",
    Icon: DashboardIcon,
    keywords: ["home", "overview", "summary", "kpi", "balance"],
  },
  {
    id: "wallet",
    title: "Wallet",
    subtitle: "Balances, deposits, on-chain wallet",
    href: "/wallet",
    group: "Pages",
    Icon: WalletIcon,
    keywords: ["wallet", "balance", "deposit", "onchain", "usdc"],
  },
  {
    id: "wallet-transfer",
    title: "New transfer",
    subtitle: "Send USDC to a contact or address",
    href: "/wallet/transfer",
    group: "Quick actions",
    Icon: SendIcon,
    keywords: ["transfer", "send", "pay", "payment", "withdraw"],
  },
  {
    id: "wallet-transfers",
    title: "Transfer history",
    subtitle: "All incoming & outgoing transfers",
    href: "/wallet/transfers",
    group: "Pages",
    Icon: HistoryIcon,
    keywords: ["history", "transfers", "activity", "transactions"],
  },
  {
    id: "wallet-ramp",
    title: "Bank transfers",
    subtitle: "Bank deposits & Nigerian bank payouts",
    href: "/wallet/ramp",
    group: "Pages",
    Icon: LandmarkIcon,
    keywords: [
      "bank",
      "naira",
      "ngn",
      "deposit",
      "payout",
      "withdraw",
      "onramp",
      "offramp",
    ],
  },
  {
    id: "buckets",
    title: "Buckets",
    subtitle: "Organize funds into sub-accounts",
    href: "/buckets",
    group: "Pages",
    Icon: BucketsIcon,
    keywords: ["buckets", "accounts", "subaccounts", "ledger"],
  },
  {
    id: "buckets-new",
    title: "New bucket",
    subtitle: "Create a new sub-account",
    href: "/buckets/new",
    group: "Quick actions",
    Icon: PlusSquareIcon,
    keywords: ["new", "create", "bucket", "account"],
  },
  {
    id: "contacts",
    title: "Contacts / Payees",
    subtitle: "Saved recipients and counterparties",
    href: "/contacts",
    group: "Pages",
    Icon: UsersIcon,
    keywords: ["contacts", "payee", "recipients", "vendors"],
  },
  {
    id: "contacts-new",
    title: "New payee",
    subtitle: "Add a new saved recipient",
    href: "/contacts/new",
    group: "Quick actions",
    Icon: PlusSquareIcon,
    keywords: ["new", "add", "payee", "contact", "recipient"],
  },
  {
    id: "invoices",
    title: "Invoices",
    subtitle: "Send receivables & track payment",
    href: "/invoices",
    group: "Pages",
    Icon: InvoicesIcon,
    keywords: ["invoice", "bill", "receivable", "payment request"],
  },
  {
    id: "invoices-new",
    title: "New invoice",
    subtitle: "Bill a customer or counterparty",
    href: "/invoices/new",
    group: "Quick actions",
    Icon: PlusSquareIcon,
    keywords: ["new", "create", "invoice", "bill", "receivable"],
  },
  {
    id: "payment-links",
    title: "Payment Links",
    subtitle: "One-off and reusable checkout links",
    href: "/payment-links",
    group: "Pages",
    Icon: PaymentLinksIcon,
    keywords: ["payment", "payments", "links", "checkout", "cashier"],
  },
  {
    id: "payment-links-new",
    title: "New payment link",
    subtitle: "Create a shareable checkout URL",
    href: "/payment-links/new",
    group: "Quick actions",
    Icon: PlusSquareIcon,
    keywords: ["new", "create", "payment", "checkout", "link"],
  },
  {
    id: "payroll",
    title: "Payroll",
    subtitle: "Runs, payees, approvals & history",
    href: "/payroll",
    group: "Pages",
    Icon: PayrollIcon,
    keywords: ["payroll", "salary", "pay", "payees", "payout"],
  },
  {
    id: "payroll-payees",
    title: "Payroll payees",
    subtitle: "Manage salaried team members",
    href: "/payroll/payees",
    group: "Pages",
    Icon: UsersIcon,
    keywords: ["payees", "employees", "staff", "salary", "team"],
  },
  {
    id: "payroll-run-new",
    title: "New payroll run",
    subtitle: "Start a new payout batch",
    href: "/payroll/runs/new",
    group: "Quick actions",
    Icon: PlusSquareIcon,
    keywords: ["new", "payroll", "run", "payout", "salary"],
  },

  {
    id: "allocation-rules",
    title: "Allocation rules",
    subtitle: "Split payments across buckets",
    href: "/allocation-rules",
    group: "Pages",
    Icon: AllocationIcon,
    keywords: ["allocation", "split", "rules", "percent", "distribution"],
  },
  {
    id: "allocation-rules-new",
    title: "New allocation rule",
    subtitle: "Auto-split payments into buckets",
    href: "/allocation-rules/new",
    group: "Quick actions",
    Icon: PlusSquareIcon,
    keywords: ["new", "create", "allocation", "split", "rule"],
  },
  {
    id: "recurring",
    title: "Recurring transfers",
    subtitle: "Scheduled disbursements",
    href: "/recurring",
    group: "Pages",
    Icon: RecurringIcon,
    keywords: ["recurring", "scheduled", "cron", "repeat", "auto"],
  },
  {
    id: "insights",
    title: "Insights",
    subtitle: "Spending, cashflow, categories",
    href: "/insights",
    group: "Pages",
    Icon: InsightsIcon,
    keywords: ["insights", "analytics", "reports", "cashflow", "spending"],
  },
  {
    id: "settings",
    title: "Settings",
    subtitle: "Account, org, security & KYB",
    href: "/settings",
    group: "Pages",
    Icon: SettingsIcon,
    keywords: ["settings", "preferences", "account", "kyb", "security"],
  },
];

function score(query: string, item: SearchItem): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;

  let score = 0;
  const title = item.title.toLowerCase();
  const subtitle = item.subtitle.toLowerCase();
  const keywords = item.keywords.map((k) => k.toLowerCase());

  if (title === q) return 1000;
  if (title.startsWith(q)) score += 80;
  if (title.includes(q)) score += 40;

  for (const kw of keywords) {
    if (kw === q) score += 100;
    else if (kw.startsWith(q)) score += 30;
    else if (kw.includes(q)) score += 15;
  }

  if (subtitle.includes(q)) score += 10;

  const tokens = q.split(/\s+/).filter(Boolean);
  for (const t of tokens) {
    if (title.includes(t)) score += 12;
    if (keywords.some((k) => k.includes(t))) score += 8;
  }

  return score;
}

const MOBILE_QUERY = "(max-width: 767px)";

function subscribeMobile(callback: () => void): () => void {
  const media = window.matchMedia(MOBILE_QUERY);
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}

function getMobileSnapshot(): boolean {
  return window.matchMedia(MOBILE_QUERY).matches;
}

function useIsMobile(): boolean {
  return useSyncExternalStore(subscribeMobile, getMobileSnapshot, () => false);
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

export default function CommandPalette({ open, onClose }: CommandPaletteProps) {
  if (!open) return null;
  return <CommandPaletteDialog onClose={onClose} />;
}

function CommandPaletteDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const pathname = usePathname();
  const inputRef = useRef<HTMLInputElement>(null);
  const isMobile = useIsMobile();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  useEffect(() => {
    // On mobile the search panel opens as a bottom drawer. Keep the keyboard
    // hidden until the user taps the input; desktop can still type straight away.
    if (isMobile) return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [isMobile]);

  const results = useMemo(() => {
    const q = query.trim();
    const ranked = SEARCH_INDEX.map((item) => ({
      item,
      s: score(q, item),
    }))
      .filter((r) => r.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, isMobile ? 5 : 10)
      .map((r) => r.item);

    return ranked;
  }, [query, isMobile]);

  const activeIndex = Math.min(active, Math.max(0, results.length - 1));

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setActive(Math.min(activeIndex + 1, Math.max(0, results.length - 1)));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActive(Math.max(0, activeIndex - 1));
      } else if (e.key === "Enter") {
        e.preventDefault();
        const target = results[activeIndex];
        if (target) {
          onClose();
          router.push(target.href);
        }
      }
    }

    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [results, activeIndex, onClose, router]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center md:items-start md:px-4 md:pt-[10vh]"
      onClick={onClose}
    >
      <div className="absolute inset-0 bg-black/20 md:bg-transparent md:backdrop-blur-[5px]" />

      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        className="search-drawer relative w-full max-w-xl self-end overflow-hidden rounded-t-2xl border-t border-[#E5E9F2] bg-white shadow-[0_-16px_48px_-16px_rgba(11,30,63,0.25)] md:self-start md:rounded-xl md:border md:shadow-2xl"
      >
        <div
          aria-hidden="true"
          className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-[#E5E9F2] md:hidden"
        />

        <div className="flex shrink-0 items-center gap-2.5 border-b border-[#F2F4F8] px-4 md:gap-3">
          <SearchIcon className="h-4 w-4 shrink-0 text-[#7C8CA6] md:h-5 md:w-5" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            placeholder="Search pages, actions, payments…"
            className="h-11 flex-1 bg-transparent text-[13px] text-[#0D0D0D] placeholder:text-[#686868] focus:outline-none md:h-14 md:text-sm"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#7C8CA6] transition-colors hover:bg-[#F2F4F8] hover:text-[#0B1E3F] md:hidden"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[calc(85dvh-4.5rem)] overflow-y-auto overscroll-contain scrollbar-hide px-2 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:max-h-[50vh] md:p-2">
          {results.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-[#7C8CA6]">
              {query.trim()
                ? `No results for "${query}"`
                : "Start typing to search pages & quick actions"}
            </div>
          ) : (
            grouped(results).map(([group, items]) => (
              <div key={group} className="mb-4 last:mb-0 md:mb-3 md:last:mb-1">
                <p className="px-3 pt-2 pb-2 text-[10px] font-semibold tracking-wide uppercase text-[#7C8CA6] md:pb-1">
                  {group}
                </p>
                <ul className="space-y-1 md:space-y-0.5">
                  {items.map((it) => {
                    const flatIndex = results.indexOf(it);
                    const isActive = flatIndex === activeIndex;
                    return (
                      <li key={it.id}>
                        <button
                          onMouseEnter={() => setActive(flatIndex)}
                          onClick={() => {
                            onClose();
                            router.push(it.href);
                          }}
                          className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors md:rounded-lg md:py-2.5 ${
                            isActive ? "bg-[#f7f8f9]" : "hover:bg-[#F7F8FB]"
                          } ${pathname === it.href ? "ring-1 ring-inset ring-[#E5E9F2]" : ""}`}
                        >
                          <span
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                              isActive ? "bg-white text-[#333333]" : "bg-[#F7F8FB] text-[#3E4A6B]"
                            }`}
                          >
                            <it.Icon className="h-4 w-4 md:h-4.5 md:w-4.5" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[13px] font-medium text-[#0B1E3F] md:text-xs">
                              {it.title}
                              {pathname === it.href && (
                                <span className="ml-2 text-[9px] font-medium text-[#7C8CA6] uppercase tracking-wide">
                                  
                                </span>
                              )}
                            </p>
                            <p className="hidden truncate text-[10px] text-[#7C8CA6] md:block">
                              {it.subtitle}
                            </p>
                          </div>
                          <ArrowUpRightIcon className="hidden h-4 w-4 shrink-0 text-[#7C8CA6] md:block" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))
          )}
        </div>

        
      </div>
    </div>
  );
}

function grouped(items: SearchItem[]): [string, SearchItem[]][] {
  const order = ["Quick actions", "Pages"];
  const map = new Map<string, SearchItem[]>();
  for (const it of items) {
    if (!map.has(it.group)) map.set(it.group, []);
    map.get(it.group)!.push(it);
  }
  return order
    .filter((g) => map.has(g))
    .concat(Array.from(map.keys()).filter((g) => !order.includes(g)))
    .map((g) => [g, map.get(g)!]);
}
