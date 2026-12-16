"use client";

// app/components/BridgeDepositPanel.tsx
//
// "Deposit from another chain" for the Add funds modal. A payer with USDC on
// Base or another supported chain signs one CCTP v2 burn in their own wallet
// and Circle's Forwarding Service mints native USDC straight to the org's Arc
// address. Comparta's existing inbound webhook then credits the ledger, so
// this panel deliberately stops at "USDC landed on Arc".
//
// App Kit is loaded lazily by DepositModal (next/dynamic) so the normal
// address/QR and bank tabs don't pay for the bridge SDK.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowDown,
  Check,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  Loader2,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { AppKit, KitError, type BridgeParams, type BridgeResult } from "@circle-fin/app-kit";
import {
  createPublicClient,
  erc20Abi,
  formatUnits,
  http,
  parseUnits,
  type EIP1193Provider as ViemEip1193Provider,
} from "viem";
import InfoTooltip from "@/app/components/InfoTooltip";
import {
  BRIDGE_SETTLEMENT_CHAIN,
  BRIDGE_SETTLEMENT_EXPLORER_URL,
  BRIDGE_SOURCE_CHAINS,
  type BridgeSourceChain,
} from "@/lib/config/bridgeChains";
import { SETTLEMENT_CHAIN_LABEL } from "@/lib/config/clientChains";

// ── App Kit / wallet plumbing ─────────────────────────────────────────

type CircleAdapter = Awaited<
  ReturnType<
    (typeof import("@circle-fin/adapter-viem-v2"))["createViemAdapterFromProvider"]
  >
>;

// App Kit and the viem adapter each bundle their own copy of the chain
// definition types. They are structurally identical at runtime, but the
// adapter's enum has a few newer chain literals, so TypeScript sees them as
// different. Everything below only relies on the runtime adapter contract.
type AppKitAdapter = BridgeParams["from"]["adapter"];

interface Eip1193Provider {
  request(args: { method: string; params?: unknown }): Promise<unknown>;
  on?(event: string, handler: (...args: unknown[]) => void): void;
  removeListener?(event: string, handler: (...args: unknown[]) => void): void;
}

let clientKit: AppKit | null = null;

function getKit(): AppKit {
  if (!clientKit) clientKit = new AppKit();
  return clientKit;
}

function getProvider(): Eip1193Provider | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { ethereum?: Eip1193Provider }).ethereum ?? null;
}

async function switchToChain(
  provider: Eip1193Provider,
  chain: BridgeSourceChain
): Promise<void> {
  const chainId = `0x${chain.chainId.toString(16)}`;
  try {
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId }],
    });
  } catch (error) {
    if (!isUnknownChainError(error)) throw error;
    // The wallet has never seen this network (common on Sepolia). Add it,
    // which also switches to it.
    await provider.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId,
          chainName: chain.label,
          nativeCurrency: {
            name: chain.nativeCurrency.name,
            symbol: chain.nativeCurrency.symbol,
            decimals: chain.nativeCurrency.decimals,
          },
          rpcUrls: [chain.rpcUrl],
          blockExplorerUrls: [chain.explorerBaseUrl],
        },
      ],
    });
  }
}

function isUnknownChainError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as {
    code?: number;
    data?: { originalError?: { code?: number } };
  };
  return (
    candidate.code === 4902 ||
    candidate.data?.originalError?.code === 4902
  );
}

function friendlyError(error: unknown): string {
  if (error instanceof KitError) {
    const text = `${error.name} ${error.message}`.toLowerCase();
    if (/reject|denied|cancel/.test(text)) return "Cancelled.";
    if (error.type === "BALANCE") return "Not enough USDC.";
    if (error.type === "NETWORK" || error.type === "RPC") {
      return "Network hiccup. Try again.";
    }
    if (error.type === "RATE_LIMIT") return "Too many attempts. Wait a moment.";
    if (error.type === "INPUT" && text.includes("unsupported_route")) {
      return "This route isn't available right now.";
    }
    return "Deposit didn't complete. Try again.";
  }
  const text = error instanceof Error ? error.message : "";
  if (/reject|denied|cancel/i.test(text)) return "Cancelled.";
  if (/insufficient|balance/i.test(text)) return "Not enough USDC.";
  return "Deposit didn't complete. Try again.";
}

// ── Small formatting helpers ──────────────────────────────────────────

function formatUsdc(value: number, decimals = 2): string {
  if (!Number.isFinite(value)) return "0";
  return value.toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  });
}

function parseAmount(value: string): string | null {
  let next = value.trim();
  if (next.startsWith(".")) next = `0${next}`;
  if (next.endsWith(".")) next = next.slice(0, -1);
  if (!/^\d+(\.\d{1,6})?$/.test(next)) return null;
  const numeric = Number(next);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return next;
}

function truncateAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

// ── Step tracking ─────────────────────────────────────────────────────

type StepKey = "approve" | "burn" | "attest" | "mint";
type StepState = "pending" | "active" | "done" | "skipped" | "error";
type Phase = "form" | "running" | "success" | "error";

const STEP_ORDER: StepKey[] = ["approve", "burn", "attest", "mint"];

const EMPTY_STEPS: Record<StepKey, StepState> = {
  approve: "pending",
  burn: "pending",
  attest: "pending",
  mint: "pending",
};

const METHOD_STEP: Record<string, StepKey> = {
  approve: "approve",
  burn: "burn",
  fetchAttestation: "attest",
  reAttest: "attest",
  mint: "mint",
};

function stepKeyFromName(name: string): StepKey | null {
  const normalized = name.toLowerCase().replace(/\s+/g, "");
  if (normalized.includes("approve")) return "approve";
  if (normalized.includes("burn")) return "burn";
  if (normalized.includes("attest") || normalized.includes("fetch")) {
    return "attest";
  }
  if (normalized.includes("mint")) return "mint";
  return null;
}

function advanceStep(
  steps: Record<StepKey, StepState>,
  step: StepKey,
  state: StepState
): Record<StepKey, StepState> {
  const next = { ...steps };
  const index = STEP_ORDER.indexOf(step);
  for (let i = 0; i < index; i += 1) {
    if (next[STEP_ORDER[i]] !== "error") next[STEP_ORDER[i]] = "done";
  }
  next[step] = state;
  if (state === "done" || state === "skipped") {
    for (let i = index + 1; i < STEP_ORDER.length; i += 1) {
      if (next[STEP_ORDER[i]] === "pending") {
        next[STEP_ORDER[i]] = "active";
        break;
      }
    }
  }
  return next;
}

function stepsFromResult(
  result: BridgeResult
): Record<StepKey, StepState> {
  const next = { ...EMPTY_STEPS };
  for (const step of result.steps) {
    const key = stepKeyFromName(step.name);
    if (!key) continue;
    next[key] =
      step.state === "success" || step.state === "noop"
        ? "done"
        : step.state === "error"
          ? "error"
          : "active";
  }
  if (result.state === "success") {
    for (const key of STEP_ORDER) next[key] = "done";
  }
  return next;
}

function resultExplorerUrl(result: BridgeResult | null): string | null {
  if (!result) return null;
  for (const key of ["mint", "burn"] as const) {
    const step = result.steps.find(
      (candidate) =>
        stepKeyFromName(candidate.name) === key && candidate.explorerUrl
    );
    if (step?.explorerUrl) return step.explorerUrl;
  }
  const txHash = result.steps.find(
    (candidate) => stepKeyFromName(candidate.name) === "mint" && candidate.txHash
  )?.txHash;
  return txHash ? `${BRIDGE_SETTLEMENT_EXPLORER_URL}/tx/${txHash}` : null;
}

function StepDot({ state }: { state: StepState }) {
  if (state === "done" || state === "skipped") {
    return (
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
        <Check size={13} strokeWidth={3} />
      </span>
    );
  }
  if (state === "active") {
    return (
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#EEF3FF] text-[#2A5CE6]">
        <Loader2 size={13} className="animate-spin" />
      </span>
    );
  }
  if (state === "error") {
    return (
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-rose-50 text-rose-600">
        <AlertCircle size={13} />
      </span>
    );
  }
  return (
    <span className="flex h-6 w-6 items-center justify-center rounded-full border border-[#E5E9F2] bg-white">
      <span className="h-1.5 w-1.5 rounded-full bg-[#D5DCE8]" />
    </span>
  );
}

// ── Panel ─────────────────────────────────────────────────────────────

interface BridgeDepositPanelProps {
  /** The organization's Arc address — the CCTP mint recipient. */
  address: string;
  onClose: () => void;
  onBusyChange?: (busy: boolean) => void;
}

export default function BridgeDepositPanel({
  address,
  onClose,
  onBusyChange,
}: BridgeDepositPanelProps) {
  const router = useRouter();
  const adapterRef = useRef<AppKitAdapter | null>(null);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chainMenuRef = useRef<HTMLDivElement | null>(null);

  const [sourceChain, setSourceChain] = useState<BridgeSourceChain>(
    BRIDGE_SOURCE_CHAINS[0]
  );
  const [account, setAccount] = useState<string | null>(null);
  const [hasWallet] = useState(() => Boolean(getProvider()));
  const [connecting, setConnecting] = useState(false);
  const [chainMenuOpen, setChainMenuOpen] = useState(false);

  // Balance and quotes are stored together with the key they were fetched for,
  // so a chain/account/amount change hides stale data without needing an
  // effect that resets state synchronously.
  const [balanceState, setBalanceState] = useState<{
    key: string;
    value: bigint | null;
  } | null>(null);

  const [amount, setAmount] = useState("");
  const [quoteState, setQuoteState] = useState<{
    key: string;
    data: { receive: number; fee: number } | null;
    pending: boolean;
  } | null>(null);

  const [phase, setPhase] = useState<Phase>("form");
  const [steps, setSteps] = useState<Record<StepKey, StepState>>(EMPTY_STEPS);
  const [result, setResult] = useState<BridgeResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  // ── wallet session ──────────────────────────────────────────────────

  useEffect(() => {
    const provider = getProvider();
    if (!provider) return;

    let cancelled = false;

    provider
      .request({ method: "eth_accounts" })
      .then((accounts) => {
        if (cancelled) return;
        const list = accounts as string[];
        if (list[0]) setAccount(list[0]);
      })
      .catch(() => {
        // Silent: the user can still connect explicitly.
      });

    const onAccountsChanged = (...args: unknown[]) => {
      const list = (args[0] ?? []) as string[];
      adapterRef.current = null;
      setAccount(list[0] ?? null);
      setAmount("");
    };

    provider.on?.("accountsChanged", onAccountsChanged);
    return () => {
      cancelled = true;
      provider.removeListener?.("accountsChanged", onAccountsChanged);
    };
  }, []);

  useEffect(() => {
    return () => {
      onBusyChange?.(false);
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    };
  }, [onBusyChange]);

  useEffect(() => {
    if (!chainMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!chainMenuRef.current?.contains(event.target as Node)) {
        setChainMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [chainMenuOpen]);

  const getAdapter = useCallback(
    async (provider: Eip1193Provider): Promise<AppKitAdapter> => {
      if (adapterRef.current) return adapterRef.current;
      const { createViemAdapterFromProvider } = await import(
        "@circle-fin/adapter-viem-v2"
      );
      const adapter: CircleAdapter = await createViemAdapterFromProvider({
        provider: provider as ViemEip1193Provider,
        capabilities: { addressContext: "user-controlled" },
      });
      const compatible = adapter as unknown as AppKitAdapter;
      adapterRef.current = compatible;
      return compatible;
    },
    []
  );

  // ── balance ─────────────────────────────────────────────────────────

  const balanceKey = account ? `${account}|${sourceChain.chain}` : null;

  useEffect(() => {
    if (!balanceKey || !account) return;
    let cancelled = false;
    const client = createPublicClient({ transport: http(sourceChain.rpcUrl) });
    client
      .readContract({
        address: sourceChain.usdcAddress,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [account as `0x${string}`],
      })
      .then((value) => {
        if (!cancelled) {
          setBalanceState({ key: balanceKey, value: value as bigint });
        }
      })
      .catch(() => {
        if (!cancelled) setBalanceState({ key: balanceKey, value: null });
      });
    return () => {
      cancelled = true;
    };
  }, [account, balanceKey, sourceChain.rpcUrl, sourceChain.usdcAddress]);

  const balance =
    balanceState && balanceState.key === balanceKey
      ? balanceState.value
      : null;
  const balanceLoading = Boolean(account && balanceState?.key !== balanceKey);

  // ── live quote ──────────────────────────────────────────────────────

  const parsedAmount = parseAmount(amount);

  const quoteKey =
    parsedAmount && account && address
      ? `${account}|${sourceChain.chain}|${address}|${parsedAmount}`
      : null;

  useEffect(() => {
    if (!parsedAmount || !quoteKey || !address) return;

    let cancelled = false;
    const timer = setTimeout(async () => {
      if (cancelled) return;
      setQuoteState({ key: quoteKey, data: null, pending: true });
      try {
        const provider = getProvider();
        if (!provider) return;
        const adapter = await getAdapter(provider);
        const quote = await getKit().estimateBridge({
          from: { adapter, chain: sourceChain.chain },
          to: {
            chain: BRIDGE_SETTLEMENT_CHAIN,
            recipientAddress: address,
            useForwarder: true,
          },
          amount: parsedAmount,
          token: "USDC",
          config: { transferSpeed: "FAST" },
        });
        if (cancelled) return;
        const fee = quote.fees.reduce(
          (total, item) =>
            item.token === "USDC" && item.amount
              ? total + Number(item.amount)
              : total,
          0
        );
        setQuoteState({
          key: quoteKey,
          data: { fee, receive: Math.max(0, Number(parsedAmount) - fee) },
          pending: false,
        });
      } catch {
        if (!cancelled) {
          setQuoteState({ key: quoteKey, data: null, pending: false });
        }
      }
    }, 500);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [parsedAmount, quoteKey, address, sourceChain, getAdapter]);

  const activeQuote = quoteState?.key === quoteKey ? quoteState : null;
  const estimate = activeQuote?.data ?? null;
  const estimating = Boolean(activeQuote?.pending);

  // ── actions ─────────────────────────────────────────────────────────

  async function handleConnect() {
    const provider = getProvider();
    if (!provider) {
      setError("No browser wallet found.");
      return;
    }
    setConnecting(true);
    setError(null);
    try {
      const accounts = (await provider.request({
        method: "eth_requestAccounts",
      })) as string[];
      const next = accounts[0] ?? null;
      if (!next) throw new Error("No account selected.");
      adapterRef.current = null;
      setAccount(next);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setConnecting(false);
    }
  }

  function handleMax() {
    if (balance === null) return;
    const formatted = formatUnits(balance, 6)
      .replace(/(\.\d*?)0+$/, "$1")
      .replace(/\.$/, "");
    setAmount(formatted);
  }

  function handleAmountChange(value: string) {
    const cleaned = value.replace(/,/g, "").replace(/[^\d.]/g, "");
    const [whole, ...fraction] = cleaned.split(".");
    const next =
      fraction.length > 0
        ? `${whole}.${fraction.join("").slice(0, 6)}`
        : whole;
    setAmount(next.startsWith(".") ? `0${next}` : next.slice(0, 24));
    setError(null);
  }

  function resetToForm() {
    setPhase("form");
    setError(null);
    setResult(null);
    setSteps(EMPTY_STEPS);
  }

  async function execute(resume: boolean) {
    const provider = getProvider();
    if (!provider || !account) {
      setError("Connect a wallet first.");
      return;
    }
    const normalized = parseAmount(amount);
    if (!normalized) {
      setError("Enter an amount.");
      return;
    }
    const units = parseUnits(normalized, 6);
    if (balance !== null && units > balance) {
      setError("Amount is more than your balance.");
      return;
    }
    if (!address) {
      setError("No Arc address on file.");
      return;
    }

    setError(null);
    setChainMenuOpen(false);
    setPhase("running");
    setResult(null);
    setSteps({ ...EMPTY_STEPS, approve: "active" });
    onBusyChange?.(true);

    let burned = false;

    try {
      await switchToChain(provider, sourceChain);
      const adapter = await getAdapter(provider);
      const kit = getKit();

      const onEvent = (payload: unknown) => {
        const event = payload as {
          method?: string;
          values?: { state?: string };
        };
        if (!event?.method) return;
        const step = METHOD_STEP[event.method];
        if (!step) return;
        const state = event.values?.state;
        if (state === "success" || state === "noop") {
          if (step === "burn") burned = true;
          setSteps((current) =>
            advanceStep(
              current,
              step,
              state === "noop" ? "skipped" : "done"
            )
          );
        } else if (state === "error") {
          setSteps((current) => advanceStep(current, step, "error"));
        } else if (state === "pending") {
          setSteps((current) => advanceStep(current, step, "active"));
        }
      };

      kit.on("*", onEvent);
      try {
        const nextResult =
          resume && result
            ? await kit.retryBridge(result, { from: adapter })
            : await kit.bridge({
                from: { adapter, chain: sourceChain.chain },
                to: {
                  chain: BRIDGE_SETTLEMENT_CHAIN,
                  recipientAddress: address,
                  useForwarder: true,
                },
                amount: normalized,
                token: "USDC",
                config: { transferSpeed: "FAST" },
              });
        finish(nextResult);
      } finally {
        kit.off("*", onEvent);
      }
    } catch (err) {
      if (burned) {
        // The burn already happened; Circle's forwarder will keep trying to
        // mint. Treat it as sent rather than inviting a second burn.
        setSteps((current) => {
          const next = { ...current };
          next.attest = next.attest === "error" ? "error" : "done";
          if (next.mint === "pending") next.mint = "active";
          return next;
        });
        setResult(null);
        setPhase("success");
        onBusyChange?.(false);
        router.refresh();
      } else {
        setError(friendlyError(err));
        setSteps((current) => {
          const active = STEP_ORDER.find((key) => current[key] === "active");
          return active
            ? advanceStep(current, active, "error")
            : current;
        });
        setPhase("error");
        onBusyChange?.(false);
      }
    }
  }

  function finish(nextResult: BridgeResult) {
    setResult(nextResult);
    setSteps(stepsFromResult(nextResult));
    if (nextResult.state === "success") {
      setPhase("success");
      onBusyChange?.(false);
      router.refresh();
      // The branded balance is ledger-backed; give the inbound webhook a
      // second chance to land after the mint confirms.
      refreshTimer.current = setTimeout(() => router.refresh(), 6000);
    } else {
      setError("Deposit didn't complete. Try again.");
      setPhase("error");
      onBusyChange?.(false);
    }
  }

  // ── derived view state ──────────────────────────────────────────────

  const amountUnits = parsedAmount ? parseUnits(parsedAmount, 6) : null;
  const overBalance =
    amountUnits !== null && balance !== null && amountUnits > balance;
  const canDeposit = Boolean(
    account && parsedAmount && !overBalance && address
  );

  const receiveDisplay = estimate
    ? formatUsdc(estimate.receive, 2)
    : parsedAmount
      ? formatUsdc(Number(parsedAmount), 2)
      : "0";

  const explorerUrl = useMemo(() => resultExplorerUrl(result), [result]);

  const stepRows = useMemo(
    () => [
      {
        key: "approve" as const,
        label: "Approve USDC",
        hint: "Allow the bridge to move it",
      },
      {
        key: "burn" as const,
        label: `Send from ${sourceChain.label}`,
        hint: "Signed in your wallet",
      },
      {
        key: "attest" as const,
        label: "Circle attestation",
        hint: "Verifies the transfer",
      },
      {
        key: "mint" as const,
        label: `Mint on ${SETTLEMENT_CHAIN_LABEL}`,
        hint: "Usually under 2 minutes",
      },
    ],
    [sourceChain.label]
  );

  // ── running / success / error ───────────────────────────────────────

  if (phase !== "form") {
    const success = phase === "success";
    const running = phase === "running";
    return (
      <div className="space-y-5">
        <div className="text-center">
          <div
            className={`mx-auto flex h-14 w-14 items-center justify-center rounded-full ${
              running
                ? "bg-[#EEF3FF] text-[#2A5CE6]"
                : success
                  ? "bg-emerald-50 text-emerald-600"
                  : "bg-rose-50 text-rose-600"
            }`}
          >
            {running ? (
              <Loader2 size={28} className="animate-spin" />
            ) : success ? (
              <CheckCircle2 size={28} />
            ) : (
              <AlertCircle size={28} />
            )}
          </div>
          <p className="mt-3 text-lg font-semibold text-[#0B1E3F]">
            {running ? "Depositing…" : success ? "Deposited" : "Deposit interrupted"}
          </p>
          <p className="mt-1 text-sm text-[#3E4A6B]">
            {estimate ? `≈ ${receiveDisplay}` : amount || "0"} USDC →{" "}
            {SETTLEMENT_CHAIN_LABEL}
          </p>
          {running && (
            <p className="mt-1 text-[11px] text-[#7C8CA6]">
              Keep this window open.
            </p>
          )}
          {success && (
            <p className="mt-1 text-[11px] text-[#7C8CA6]">
              Balance updates in a moment.
            </p>
          )}
          {!success && !running && error && (
            <p className="mt-1 text-[11px] text-rose-600">{error}</p>
          )}
        </div>

        <div className="rounded-2xl border border-[#E5E9F2] bg-white p-4">
          <ol className="space-y-4">
            {stepRows.map((row, index) => {
              const state = steps[row.key];
              return (
                <li key={row.key} className="flex gap-3">
                  <div className="flex flex-col items-center">
                    <StepDot state={state} />
                    {index < stepRows.length - 1 && (
                      <span
                        className={`mt-1 h-5 w-px ${
                          state === "done" || state === "skipped"
                            ? "bg-emerald-200"
                            : "bg-[#E5E9F2]"
                        }`}
                      />
                    )}
                  </div>
                  <div className="pb-1">
                    <p
                      className={`text-sm font-medium ${
                        state === "pending"
                          ? "text-[#9AA6BC]"
                          : "text-[#0B1E3F]"
                      }`}
                    >
                      {row.label}
                    </p>
                    <p className="text-[11px] text-[#7C8CA6]">{row.hint}</p>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>

        {success && explorerUrl && (
          <a
            href={explorerUrl}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-center gap-1.5 text-xs font-semibold text-[#2A5CE6] hover:underline"
          >
            View transaction <ExternalLink size={13} />
          </a>
        )}

        {!running &&
          (success ? (
            <button
              type="button"
              onClick={onClose}
              className="w-full rounded-xl bg-[#2A5CE6] px-5 py-3.5 text-sm font-semibold text-white shadow-[0_10px_24px_-10px_rgba(42,92,230,0.9)] transition hover:bg-[#2450d1]"
            >
              Done
            </button>
          ) : (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => void execute(Boolean(result))}
                className="w-full rounded-xl bg-[#2A5CE6] px-5 py-3.5 text-sm font-semibold text-white shadow-[0_10px_24px_-10px_rgba(42,92,230,0.9)] transition hover:bg-[#2450d1]"
              >
                {result ? "Resume deposit" : "Try again"}
              </button>
              <button
                type="button"
                onClick={resetToForm}
                className="w-full rounded-xl px-5 py-2.5 text-xs font-semibold text-[#3E4A6B] transition hover:bg-[#F7F8FB]"
              >
                Change amount
              </button>
            </div>
          ))}
      </div>
    );
  }

  // ── form ────────────────────────────────────────────────────────────

  return (
    <div className="space-y-4">
      <div>
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#7C8CA6]">
            From
          </span>
          {account && (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#3E4A6B]">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              {truncateAddress(account)}
            </span>
          )}
        </div>
        <div ref={chainMenuRef} className="relative">
          <button
            type="button"
            onClick={() => setChainMenuOpen((open) => !open)}
            aria-haspopup="listbox"
            aria-expanded={chainMenuOpen}
            className={`flex w-full items-center justify-between rounded-xl border bg-white px-3 py-2.5 text-sm font-semibold text-[#0B1E3F] transition-colors ${
              chainMenuOpen
                ? "border-[#2A5CE6] ring-2 ring-[#EEF3FF]"
                : "border-[#E5E9F2] hover:border-[#C9D4E8]"
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Image
                src={sourceChain.logo}
                alt=""
                width={20}
                height={20}
                unoptimized
                className="h-5 w-5 object-contain"
              />
              {sourceChain.label}
            </span>
            <ChevronDown
              size={16}
              className={`text-[#7C8CA6] transition-transform ${
                chainMenuOpen ? "rotate-180" : ""
              }`}
            />
          </button>
          {chainMenuOpen && (
            <div
              role="listbox"
              aria-label="Source chain"
              className="absolute left-0 right-0 top-full z-20 mt-2 max-h-56 overflow-y-auto rounded-xl border border-[#E5E9F2] bg-white p-1.5 shadow-[0_16px_36px_-14px_rgba(11,30,63,0.28)]"
            >
              <div className="grid grid-cols-2 gap-1">
                {BRIDGE_SOURCE_CHAINS.map((option) => {
                  const selected = option.chain === sourceChain.chain;
                  return (
                    <button
                      key={option.chain}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => {
                        setSourceChain(option);
                        setError(null);
                        setChainMenuOpen(false);
                      }}
                      className={`flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition-colors ${
                        selected
                          ? "bg-[#EEF3FF] text-[#0B1E3F]"
                          : "text-[#3E4A6B] hover:bg-[#F7F8FB]"
                      }`}
                    >
                      <Image
                        src={option.logo}
                        alt=""
                        width={18}
                        height={18}
                        unoptimized
                        className="h-[18px] w-[18px] shrink-0 object-contain"
                      />
                      <span className="min-w-0 flex-1 truncate">
                        {option.label}
                      </span>
                      {selected && (
                        <Check
                          size={13}
                          strokeWidth={3}
                          className="shrink-0 text-[#2A5CE6]"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="relative">
        <div className="rounded-2xl border border-[#E5E9F2] bg-white p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#7C8CA6]">
              You pay
            </span>
            <span className="flex items-center gap-1.5 text-[11px] text-[#7C8CA6]">
              {balanceLoading
                ? "Checking balance…"
                : balance !== null
                  ? `Balance ${formatUsdc(
                      Number(formatUnits(balance, 6)),
                      4
                    )}`
                  : ""}
              {balance !== null && balance > 0n && (
                <button
                  type="button"
                  onClick={handleMax}
                  className="font-semibold text-[#2A5CE6] hover:underline"
                >
                  Max
                </button>
              )}
            </span>
          </div>
          <div className="mt-1 flex items-center gap-3">
            <input
              value={amount}
              onChange={(event) => handleAmountChange(event.target.value)}
              inputMode="decimal"
              placeholder="0.00"
              aria-label={`USDC amount on ${sourceChain.label}`}
              className="w-full bg-transparent text-3xl font-semibold tabular-nums text-[#0B1E3F] outline-none placeholder:text-[#C9D4E8]"
            />
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#F7F8FB] px-2.5 py-1.5 text-xs font-semibold text-[#0B1E3F]">
              <Image
                src="/usdc.png"
                alt=""
                width={16}
                height={16}
                unoptimized
                className="h-4 w-4 rounded-full object-contain"
              />
              USDC
            </span>
          </div>
          {overBalance && (
            <p className="mt-1 text-[11px] font-medium text-rose-600">
              Not enough USDC on {sourceChain.label}.
            </p>
          )}
        </div>

        <div className="absolute left-1/2 top-full z-10 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-[#E5E9F2] bg-white text-[#2A5CE6] shadow-sm">
          <ArrowDown size={14} />
        </div>

        <div className="mt-4 rounded-2xl border border-[#E5EEFF] bg-[#F7FAFF] p-4">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1 text-xs font-medium text-[#7C8CA6]">
              You receive on {SETTLEMENT_CHAIN_LABEL}
              <InfoTooltip>
                Native USDC minted on {SETTLEMENT_CHAIN_LABEL}. Bridge fee comes
                out of the amount; network gas is paid separately in{" "}
                {sourceChain.nativeCurrency.symbol}.
              </InfoTooltip>
            </span>
            <Image
              src="/chain-logos/arc.svg"
              alt=""
              width={18}
              height={18}
              unoptimized
              className="h-[18px] w-[18px] object-contain"
            />
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-3">
            <p className="text-2xl font-semibold tabular-nums text-[#0B1E3F]">
              {estimate ? "≈ " : ""}
              {receiveDisplay}
              <span className="ml-1 text-sm font-medium text-[#7C8CA6]">
                USDC
              </span>
            </p>
            {estimating ? (
              <span className="inline-flex items-center gap-1 text-[11px] text-[#7C8CA6]">
                <Loader2 size={11} className="animate-spin" /> Quoting
              </span>
            ) : (
              estimate &&
              estimate.fee > 0 && (
                <span className="text-[11px] text-[#7C8CA6]">
                  Fee ≈ {formatUsdc(estimate.fee, 4)} USDC
                </span>
              )
            )}
          </div>
          {address && (
            <p className="mt-1.5 text-[10px] text-[#7C8CA6]">
              To {truncateAddress(address)}
            </p>
          )}
        </div>
      </div>

      {error && (
        <p className="flex items-center gap-1.5 text-xs font-medium text-rose-600">
          <AlertCircle size={13} /> {error}
        </p>
      )}

      {account ? (
        <button
          type="button"
          onClick={() => void execute(false)}
          disabled={!canDeposit}
          className="w-full rounded-xl bg-[#2A5CE6] px-5 py-3.5 text-sm font-semibold text-white shadow-[0_10px_24px_-10px_rgba(42,92,230,0.9)] transition hover:bg-[#2450d1] disabled:cursor-not-allowed disabled:bg-[#C9D4E8] disabled:shadow-none"
        >
          <span className="inline-flex items-center justify-center gap-2">
            <ShieldCheck size={16} />
            Deposit to {SETTLEMENT_CHAIN_LABEL}
          </span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void handleConnect()}
          disabled={connecting || !hasWallet}
          className="w-full rounded-lg bg-[#2A5CE6] px-5 py-3.5 text-sm font-semibold text-white  transition hover:bg-[#2450d1] disabled:cursor-not-allowed disabled:bg-[#C9D4E8] disabled:shadow-none"
        >
          <span className="inline-flex items-center justify-center gap-2">
            {connecting ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Wallet size={16} />
            )}
            {hasWallet ? "Connect wallet" : "No wallet detected"}
          </span>
        </button>
      )}

      <p className="text-center text-[11px] text-[#7C8CA6]">
        USDC arrives natively on {SETTLEMENT_CHAIN_LABEL}.
      </p>
    </div>
  );
}
