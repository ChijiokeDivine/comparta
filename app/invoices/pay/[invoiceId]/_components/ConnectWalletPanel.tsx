// app/invoices/pay/[invoiceId]/_components/ConnectWalletPanel.tsx
//
// "Connect wallet" option on the public invoice page. Loaded lazily (only
// when the payer picks it) because App Kit + the viem adapter are heavy.
//
// Two rails:
//   • Wallet on the settlement chain (Arc)  → one ERC-20 USDC transfer.
//   • Wallet on any supported source chain  → CCTP v2 bridge via App Kit,
//     delivering USDC straight to the merchant's Arc address. The bridge
//     fee is estimated first and added on top so the merchant receives the
//     exact invoice total (invoice reconciliation matches on exact amount).
"use client";

import Image from "next/image";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  Loader2,
  RotateCw,
  Wallet,
} from "lucide-react";
import {
  AppKit,
  KitError,
  type BridgeParams,
  type BridgeResult,
} from "@circle-fin/app-kit";
import {
  createPublicClient,
  encodeFunctionData,
  erc20Abi,
  formatUnits,
  http,
  parseUnits,
  type EIP1193Provider as ViemEip1193Provider,
} from "viem";
import {
  BRIDGE_SETTLEMENT_CHAIN,
  BRIDGE_SETTLEMENT_EXPLORER_URL,
  BRIDGE_SOURCE_CHAINS,
  type BridgeSourceChain,
} from "@/lib/config/bridgeChains";
import {
  CLIENT_NETWORK_PROFILE,
  SETTLEMENT_CHAIN_ID,
  SETTLEMENT_CHAIN_LABEL,
  SETTLEMENT_EXPLORER_URL,
} from "@/lib/config/clientChains";

// ── App Kit / wallet plumbing (mirrors BridgeDepositPanel) ────────────

type CircleAdapter = Awaited<
  ReturnType<
    (typeof import("@circle-fin/adapter-viem-v2"))["createViemAdapterFromProvider"]
  >
>;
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
  return (
    (window as unknown as { ethereum?: Eip1193Provider }).ethereum ?? null
  );
}

const ARC_KEY = "__arc__";

interface SwitchableChain {
  chainId: number;
  label: string;
  rpcUrl: string;
  explorerBaseUrl: string;
  nativeCurrency: { name: string; symbol: string; decimals: number };
}

// Arc pays gas in native USDC (18-decimal balance; the ERC-20 USDC we move
// for the invoice itself is the 6-decimal predeploy).
const ARC_CHAIN_META: SwitchableChain = {
  chainId: SETTLEMENT_CHAIN_ID,
  label: SETTLEMENT_CHAIN_LABEL,
  rpcUrl: CLIENT_NETWORK_PROFILE.rpcUrl,
  explorerBaseUrl: CLIENT_NETWORK_PROFILE.explorerBaseUrl,
  nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
};

function resolveTarget(chainId: number): string | null {
  if (chainId === SETTLEMENT_CHAIN_ID) return ARC_KEY;
  const source = BRIDGE_SOURCE_CHAINS.find((c) => c.chainId === chainId);
  return source ? source.chain : null;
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

async function switchToChain(
  provider: Eip1193Provider,
  chain: SwitchableChain
): Promise<void> {
  const chainId = `0x${chain.chainId.toString(16)}`;
  try {
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId }],
    });
  } catch (error) {
    if (!isUnknownChainError(error)) throw error;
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

function friendlyError(error: unknown): string {
  if (error instanceof KitError) {
    const text = `${error.name} ${error.message}`.toLowerCase();
    if (/reject|denied|cancel/.test(text)) return "Cancelled.";
    if (error.type === "BALANCE") return "Not enough USDC in this wallet.";
    if (error.type === "NETWORK" || error.type === "RPC") {
      return "Network hiccup. Please try again.";
    }
    if (error.type === "RATE_LIMIT") {
      return "Too many attempts. Wait a moment and try again.";
    }
    return "Payment didn't complete. Please try again.";
  }
  const text = error instanceof Error ? error.message : "";
  if (/reject|denied|cancel/i.test(text)) return "Cancelled.";
  if (/insufficient|balance/i.test(text)) {
    return "Not enough USDC in this wallet.";
  }
  if (/revert/i.test(text)) {
    return "The transaction failed onchain. Please try again.";
  }
  return "Payment didn't complete. Please try again.";
}

// ── Formatting / step helpers ─────────────────────────────────────────

function truncateAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function formatUsdcUnits(units: bigint): string {
  const [whole, frac = ""] = formatUnits(units, 6).split(".");
  const trimmed = frac.replace(/0+$/, "");
  const shown = trimmed.length < 2 ? frac.padEnd(2, "0") : trimmed;
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${grouped}.${shown}`;
}

/** Round a decimal string UP to micro-USDC, so a fee estimate never underpays. */
function decimalToUnitsCeil(raw: string): bigint {
  const match = raw.trim().match(/^(\d+)(?:\.(\d+))?$/);
  if (!match) return 0n;
  const whole = match[1] ?? "0";
  const frac = match[2] ?? "";
  const firstSix = frac.slice(0, 6).padEnd(6, "0");
  let units = BigInt(whole) * 1_000_000n + BigInt(firstSix);
  if (/[1-9]/.test(frac.slice(6))) units += 1n;
  return units;
}

type StepState = "pending" | "active" | "done" | "skipped" | "error";
type Phase = "idle" | "running" | "success";
type StepKey = "approve" | "burn" | "attest" | "mint" | "confirm" | "settle";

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

function resultExplorerUrl(result: BridgeResult): string | null {
  for (const key of ["mint", "burn"] as const) {
    const step = result.steps.find(
      (candidate) =>
        stepKeyFromName(candidate.name) === key && candidate.explorerUrl
    );
    if (step?.explorerUrl) return step.explorerUrl;
  }
  const txHash = result.steps.find(
    (candidate) =>
      stepKeyFromName(candidate.name) === "mint" && candidate.txHash
  )?.txHash;
  return txHash ? `${BRIDGE_SETTLEMENT_EXPLORER_URL}/tx/${txHash}` : null;
}

function StepDot({ state }: { state: StepState }) {
  if (state === "done" || state === "skipped") {
    return (
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
        <Check size={13} strokeWidth={3} />
      </span>
    );
  }
  if (state === "active") {
    return (
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#EEF3FF] text-[#2A5CE6]">
        <Loader2 size={13} className="animate-spin" />
      </span>
    );
  }
  if (state === "error") {
    return (
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-rose-50 text-rose-600">
        <AlertCircle size={13} />
      </span>
    );
  }
  return (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[#E5E9F2] bg-white">
      <span className="h-1.5 w-1.5 rounded-full bg-[#D5DCE8]" />
    </span>
  );
}

const PRIMARY_BTN_STYLE = {
  "--btn-bg": "#2A5CE6",
  "--btn-bg-hover": "#2450d1",
  "--btn-edge": "#1A3FA8",
  "--btn-edge-hover": "#17358f",
  color: "#ffffff",
} as React.CSSProperties;

const BRIDGE_STEP_KEYS = ["approve", "burn", "attest", "mint"] as const;

function advanceStep(
  steps: Record<string, StepState>,
  order: readonly string[],
  step: string,
  state: StepState
): Record<string, StepState> {
  const next = { ...steps };
  const index = order.indexOf(step);
  if (index < 0) return next;
  for (let i = 0; i < index; i += 1) {
    const key = order[i]!;
    if (next[key] !== "error") next[key] = "done";
  }
  next[step] = state;
  if (state === "done" || state === "skipped") {
    for (let i = index + 1; i < order.length; i += 1) {
      const key = order[i]!;
      if (next[key] === "pending") {
        next[key] = "active";
        break;
      }
    }
  }
  return next;
}

// ── Component ─────────────────────────────────────────────────────────

interface ConnectWalletPanelProps {
  /** Merchant's Arc address — the payment recipient. */
  address: string;
  /** Exact invoice total as a plain decimal string (max 6 decimals). */
  amount: string;
  /** Display string for the invoice total, e.g. "4,000.00 USDC". */
  amountLabel: string;
  /** Called after a payment is broadcast/confirmed so the page can refresh. */
  onSent?: () => void;
}

export default function ConnectWalletPanel({
  address,
  amount,
  amountLabel,
  onSent,
}: ConnectWalletPanelProps) {
  const adapterRef = useRef<AppKitAdapter | null>(null);
  const chainMenuRef = useRef<HTMLDivElement | null>(null);

  const [account, setAccount] = useState<string | null>(null);
  const [walletChainId, setWalletChainId] = useState<number | null>(null);
  const [targetKey, setTargetKey] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [chainMenuOpen, setChainMenuOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [steps, setSteps] = useState<Record<string, StepState>>({});
  const [explorerUrl, setExplorerUrl] = useState<string | null>(null);
  const [successNote, setSuccessNote] = useState<string | null>(null);
  const [feeNonce, setFeeNonce] = useState(0);
  const [feeState, setFeeState] = useState<{
    key: string;
    units: bigint | null;
    error: boolean;
  } | null>(null);

  // The panel is only mounted client-side (dynamic, ssr:false), so reading
  // window.ethereum during render is safe.
  const hasProvider = Boolean(getProvider());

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

  // Silent reconnect if the wallet already authorised this origin, plus
  // live account / network tracking.
  useEffect(() => {
    const provider = getProvider();
    if (!provider) return;
    let cancelled = false;

    provider
      .request({ method: "eth_accounts" })
      .then(async (accounts) => {
        if (cancelled) return;
        const list = accounts as string[];
        const first = list[0];
        if (!first) return;
        adapterRef.current = null;
        setAccount(first);
        try {
          const hex = (await provider.request({
            method: "eth_chainId",
          })) as string;
          if (cancelled) return;
          const chainId = Number(BigInt(hex));
          setWalletChainId(chainId);
          setTargetKey((current) => current ?? resolveTarget(chainId));
        } catch {
          // Leave the payer to pick a network manually.
        }
      })
      .catch(() => {
        // Silent: the payer can still connect explicitly.
      });

    const onAccountsChanged = (...args: unknown[]) => {
      const list = (args[0] ?? []) as string[];
      adapterRef.current = null;
      setAccount(list[0] ?? null);
      if (!list[0]) {
        setTargetKey(null);
        setPhase("idle");
        setError(null);
      }
    };
    const onChainChanged = (...args: unknown[]) => {
      adapterRef.current = null;
      const hex = args[0];
      if (typeof hex === "string") {
        const chainId = Number(BigInt(hex));
        setWalletChainId(chainId);
        setTargetKey(resolveTarget(chainId));
      }
    };

    provider.on?.("accountsChanged", onAccountsChanged);
    provider.on?.("chainChanged", onChainChanged);
    return () => {
      cancelled = true;
      provider.removeListener?.("accountsChanged", onAccountsChanged);
      provider.removeListener?.("chainChanged", onChainChanged);
    };
  }, []);

  // Close the network menu on outside press / Escape.
  useEffect(() => {
    if (!chainMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!chainMenuRef.current?.contains(event.target as Node)) {
        setChainMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setChainMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [chainMenuOpen]);

  const targetSource = useMemo(
    () => BRIDGE_SOURCE_CHAINS.find((c) => c.chain === targetKey) ?? null,
    [targetKey]
  );
  const isArcTarget = targetKey === ARC_KEY;
  const targetLabel = isArcTarget
    ? SETTLEMENT_CHAIN_LABEL
    : targetSource?.label ?? null;
  const targetChainId = isArcTarget
    ? SETTLEMENT_CHAIN_ID
    : targetSource?.chainId ?? null;
  const needsSwitch = Boolean(
    targetChainId !== null &&
      walletChainId !== null &&
      walletChainId !== targetChainId
  );

  const invoiceUnits = useMemo(() => {
    try {
      return parseUnits(amount, 6);
    } catch {
      return null;
    }
  }, [amount]);

  const invoiceDisplay =
    invoiceUnits !== null ? formatUsdcUnits(invoiceUnits) : amountLabel;

  // Fee estimate for bridge rails: the payer covers the bridge fee on top
  // of the invoice so the merchant receives the exact invoice amount.
  const feeKey =
    account && targetSource && invoiceUnits !== null
      ? `${account}|${targetSource.chain}|${address}|${formatUnits(invoiceUnits, 6)}|${feeNonce}`
      : null;

  useEffect(() => {
    if (!feeKey || !targetSource || invoiceUnits === null) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        const provider = getProvider();
        if (!provider) {
          if (!cancelled) setFeeState({ key: feeKey, units: null, error: true });
          return;
        }
        try {
          const adapter = await getAdapter(provider);
          const quote = await getKit().estimateBridge({
            from: { adapter, chain: targetSource.chain },
            to: {
              chain: BRIDGE_SETTLEMENT_CHAIN,
              recipientAddress: address,
              useForwarder: true,
            },
            amount: formatUnits(invoiceUnits, 6),
            token: "USDC",
            config: { transferSpeed: "FAST" },
          });
          let units = 0n;
          for (const item of quote.fees) {
            if (
              item.token === "USDC" &&
              item.amount !== null &&
              item.amount !== undefined
            ) {
              units += decimalToUnitsCeil(String(item.amount));
            }
          }
          if (!cancelled) setFeeState({ key: feeKey, units, error: false });
        } catch {
          if (!cancelled) setFeeState({ key: feeKey, units: null, error: true });
        }
      })();
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [feeKey, targetSource, invoiceUnits, address, getAdapter]);

  const feeEntry = feeKey && feeState?.key === feeKey ? feeState : null;
  const feeLoading = Boolean(feeKey) && !feeEntry;
  const feeError = Boolean(feeEntry?.error);
  const feeUnits =
    feeEntry && !feeEntry.error && feeEntry.units !== null
      ? feeEntry.units
      : null;

  const payUnits =
    invoiceUnits === null
      ? null
      : invoiceUnits + (targetSource && feeUnits !== null ? feeUnits : 0n);
  const youPayDisplay =
    payUnits !== null ? `${formatUsdcUnits(payUnits)} USDC` : amountLabel;

  const canPay = Boolean(
    account &&
      targetKey &&
      invoiceUnits !== null &&
      !feeError &&
      (!targetSource || feeUnits !== null) &&
      phase === "idle"
  );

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
      const chainHex = (await provider.request({
        method: "eth_chainId",
      })) as string;
      const chainId = Number(BigInt(chainHex));
      adapterRef.current = null;
      setAccount(next);
      setWalletChainId(chainId);
      setTargetKey(resolveTarget(chainId));
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setConnecting(false);
    }
  }

  function resetToIdle(nextError: string | null) {
    setSteps({});
    setError(nextError);
    setPhase("idle");
  }

  async function payDirect(provider: Eip1193Provider, signer: string) {
    if (invoiceUnits === null) return;
    setPhase("running");
    setSteps({ confirm: "active", settle: "pending" });
    setExplorerUrl(null);
    setSuccessNote(null);
    try {
      if (walletChainId !== SETTLEMENT_CHAIN_ID) {
        await switchToChain(provider, ARC_CHAIN_META);
        adapterRef.current = null;
        setWalletChainId(SETTLEMENT_CHAIN_ID);
      }
      const data = encodeFunctionData({
        abi: erc20Abi,
        functionName: "transfer",
        args: [address as `0x${string}`, invoiceUnits],
      });
      const hash = (await provider.request({
        method: "eth_sendTransaction",
        params: [
          {
            from: signer,
            to: CLIENT_NETWORK_PROFILE.usdcAddress,
            data,
          },
        ],
      })) as `0x${string}`;
      setSteps({ confirm: "done", settle: "active" });
      const client = createPublicClient({
        transport: http(CLIENT_NETWORK_PROFILE.rpcUrl),
      });
      const receipt = await client.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") {
        throw new Error("Transaction reverted onchain.");
      }
      setSteps({ confirm: "done", settle: "done" });
      setExplorerUrl(`${SETTLEMENT_EXPLORER_URL}/tx/${hash}`);
      setSuccessNote(
        `Payment sent on ${SETTLEMENT_CHAIN_LABEL}. This page updates automatically once it's confirmed.`
      );
      setPhase("success");
      onSent?.();
    } catch (err) {
      resetToIdle(friendlyError(err));
    }
  }

  async function payBridge(
    provider: Eip1193Provider,
    source: BridgeSourceChain,
    fee: bigint
  ) {
    if (invoiceUnits === null) return;
    const totalUnits = invoiceUnits + fee;
    const bridgeAmount = formatUnits(totalUnits, 6);
    setPhase("running");
    setSteps({ approve: "active", burn: "pending", attest: "pending", mint: "pending" });
    setExplorerUrl(null);
    setSuccessNote(null);
    let burned = false;
    try {
      if (walletChainId !== source.chainId) {
        await switchToChain(provider, source);
        adapterRef.current = null;
        setWalletChainId(source.chainId);
      }
      const adapter = await getAdapter(provider);
      const kit = getKit();

      const onEvent = (payload: unknown) => {
        const event = payload as {
          method?: string;
          values?: { state?: string };
        };
        if (!event?.method) return;
        const step = METHOD_STEP[event.method] ?? stepKeyFromName(event.method);
        if (!step) return;
        const state = event.values?.state;
        if (state === "success" || state === "noop") {
          if (step === "burn") burned = true;
          setSteps((current) =>
            advanceStep(
              current,
              BRIDGE_STEP_KEYS,
              step,
              state === "noop" ? "skipped" : "done"
            )
          );
        } else if (state === "error") {
          setSteps((current) =>
            advanceStep(current, BRIDGE_STEP_KEYS, step, "error")
          );
        } else if (state === "pending") {
          setSteps((current) =>
            advanceStep(current, BRIDGE_STEP_KEYS, step, "active")
          );
        }
      };

      kit.on("*", onEvent);
      try {
        const result = await kit.bridge({
          from: { adapter, chain: source.chain },
          to: {
            chain: BRIDGE_SETTLEMENT_CHAIN,
            recipientAddress: address,
            useForwarder: true,
          },
          amount: bridgeAmount,
          token: "USDC",
          config: { transferSpeed: "FAST" },
        });
        if (result.state !== "success") {
          throw new Error("The bridge didn't complete.");
        }
        setSteps({
          approve: "done",
          burn: "done",
          attest: "done",
          mint: "done",
        });
        setExplorerUrl(resultExplorerUrl(result));
        setSuccessNote(
          `Payment bridged to ${SETTLEMENT_CHAIN_LABEL}. This page updates automatically once it's confirmed.`
        );
        setPhase("success");
        onSent?.();
      } finally {
        kit.off("*", onEvent);
      }
    } catch (err) {
      if (burned) {
        // The burn already happened; Circle's forwarder will finish the
        // mint. Treat it as sent rather than inviting a second payment.
        setSteps((current) => ({
          ...current,
          attest: "done",
          mint:
            current.mint === "error" || current.mint === "pending"
              ? "active"
              : current.mint,
        }));
        setSuccessNote(
          `Your USDC left ${source.label}. Circle will finish delivering it to ${SETTLEMENT_CHAIN_LABEL} shortly — this page updates automatically.`
        );
        setPhase("success");
        onSent?.();
      } else {
        resetToIdle(friendlyError(err));
      }
    }
  }

  function handlePay() {
    if (!account || !targetKey || invoiceUnits === null) return;
    const provider = getProvider();
    if (!provider) {
      setError("No browser wallet found.");
      return;
    }
    setError(null);
    if (targetKey === ARC_KEY) {
      void payDirect(provider, account);
      return;
    }
    if (targetSource && feeUnits !== null) {
      void payBridge(provider, targetSource, feeUnits);
    }
  }

  // ── render: not connected ───────────────────────────────────────────

  if (!account) {
    return (
      <div className="space-y-3">
        {!hasProvider ? (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-200/70 bg-amber-50/70 px-3.5 py-3 text-xs leading-relaxed text-amber-900">
            <Wallet size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              No browser wallet found here. Open this page in a wallet-enabled
              browser, or use the copy address or QR code options above.
            </span>
          </div>
        ) : (
          <>
            <p className="text-xs leading-relaxed text-[#5B6B85]">
              Connect your wallet to pay {amountLabel}. If your USDC is on
              another supported chain, we&apos;ll bridge it to{" "}
              {SETTLEMENT_CHAIN_LABEL} in the same step.
            </p>
            {error && (
              <div
                role="alert"
                className="rounded-xl border border-red-100 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
              >
                {error}
              </div>
            )}
            <button
              type="button"
              onClick={handleConnect}
              disabled={connecting}
              className="btn-3d w-full"
              style={PRIMARY_BTN_STYLE}
            >
              {connecting ? (
                <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              ) : (
                <Wallet size={16} aria-hidden="true" />
              )}
              {connecting ? "Connecting…" : "Connect wallet"}
            </button>
          </>
        )}
      </div>
    );
  }

  // ── render: running / success ───────────────────────────────────────

  if (phase === "running" || phase === "success") {
    const success = phase === "success";
    const direct = isArcTarget;
    const rows = direct
      ? [
          {
            key: "confirm",
            label: "Confirm in wallet",
            hint: `Sends USDC on ${SETTLEMENT_CHAIN_LABEL}`,
          },
          {
            key: "settle",
            label: `Confirming on ${SETTLEMENT_CHAIN_LABEL}`,
            hint: "Usually a few seconds",
          },
        ]
      : [
          {
            key: "approve",
            label: "Approve USDC",
            hint: "Allow the bridge to move it",
          },
          {
            key: "burn",
            label: `Send from ${targetSource?.label ?? "your wallet"}`,
            hint: "Signed in your wallet",
          },
          {
            key: "attest",
            label: "Circle attestation",
            hint: "Verifies the transfer",
          },
          {
            key: "mint",
            label: `Mint on ${SETTLEMENT_CHAIN_LABEL}`,
            hint: "Usually under 2 minutes",
          },
        ];

    return (
      <div className="space-y-4">
        <div className="flex flex-col items-center text-center">
          <span
            className={`flex h-12 w-12 items-center justify-center rounded-full ${
              success
                ? "animate-[payPop_.35s_cubic-bezier(.22,1,.36,1)] bg-emerald-50 text-emerald-600 motion-reduce:animate-none"
                : "bg-[#EEF3FF] text-[#2A5CE6]"
            }`}
          >
            {success ? (
              <CheckCircle2 size={24} aria-hidden="true" />
            ) : (
              <Loader2 size={24} className="animate-spin" aria-hidden="true" />
            )}
          </span>
          <p className="mt-2.5 text-sm font-semibold text-[#0B1E3F]">
            {success
              ? "Payment sent"
              : direct
                ? "Sending payment…"
                : "Bridging payment…"}
          </p>
          <p className="mt-0.5 text-xs tabular-nums text-[#7C8CA6]">
            {youPayDisplay}
            {direct
              ? ` on ${SETTLEMENT_CHAIN_LABEL}`
              : ` from ${targetSource?.label ?? "wallet"} → ${SETTLEMENT_CHAIN_LABEL}`}
          </p>
        </div>

        <ol className="space-y-3.5 rounded-xl border border-[#E5E9F2] bg-[#FBFCFE] p-3.5">
          {rows.map((row, index) => {
            const state = steps[row.key] ?? "pending";
            return (
              <li key={row.key} className="flex gap-3">
                <div className="flex flex-col items-center">
                  <StepDot state={state} />
                  {index < rows.length - 1 && (
                    <span
                      className={`mt-1 h-4 w-px ${
                        state === "done" || state === "skipped"
                          ? "bg-emerald-200"
                          : "bg-[#E5E9F2]"
                      }`}
                    />
                  )}
                </div>
                <div className="pb-0.5">
                  <p
                    className={`text-[13px] font-medium ${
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

        {success && explorerUrl && (
          <a
            href={explorerUrl}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-center gap-1.5 text-xs font-semibold text-[#2A5CE6] hover:underline"
          >
            View transaction <ExternalLink size={13} aria-hidden="true" />
          </a>
        )}
        <p className="text-center text-[11px] leading-relaxed text-[#7C8CA6]">
          {success
            ? successNote ??
              "This page updates automatically once the payment is confirmed."
            : "Keep this window open until the payment finishes."}
        </p>
      </div>
    );
  }

  // ── render: connected (idle) ────────────────────────────────────────

  const walletTarget = walletChainId !== null ? resolveTarget(walletChainId) : null;
  const walletUnsupported = walletChainId !== null && walletTarget === null;
  const targetLogo = isArcTarget
    ? "/chain-logos/arc.svg"
    : targetSource?.logo ?? null;

  return (
    <div className="space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 rounded-full border border-[#E5E9F2] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#3E4A6B]">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
          <span className="font-mono">{truncateAddress(account)}</span>
        </span>

        <div ref={chainMenuRef} className="relative">
          <button
            type="button"
            onClick={() => setChainMenuOpen((open) => !open)}
            aria-haspopup="listbox"
            aria-expanded={chainMenuOpen}
            className={`inline-flex items-center gap-1.5 rounded-full border bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#0B1E3F] transition-colors ${
              chainMenuOpen
                ? "border-[#2A5CE6] ring-2 ring-[#EEF3FF]"
                : "border-[#E5E9F2] hover:border-[#C9D4E8]"
            }`}
          >
            {targetLogo ? (
              <Image
                src={targetLogo}
                alt=""
                width={14}
                height={14}
                unoptimized
                className="h-3.5 w-3.5 object-contain"
              />
            ) : null}
            {targetLabel ?? "Choose network"}
            <ChevronDown
              size={13}
              aria-hidden="true"
              className={`text-[#7C8CA6] transition-transform ${
                chainMenuOpen ? "rotate-180" : ""
              }`}
            />
          </button>

          {chainMenuOpen && (
            <div
              role="listbox"
              aria-label="Pay from network"
              className="absolute right-0 top-full z-30 mt-2 w-64 max-h-64 overflow-y-auto rounded-xl border border-[#E5E9F2] bg-white p-1.5 shadow-[0_16px_36px_-14px_rgba(11,30,63,0.28)]"
            >
              <p className="px-2.5 pb-1.5 pt-1 text-[10px] font-semibold uppercase tracking-wider text-[#7C8CA6]">
                Pay from
              </p>
              <div className="grid grid-cols-2 gap-0.5">
                <button
                  type="button"
                  role="option"
                  aria-selected={isArcTarget}
                  onClick={() => {
                    setTargetKey(ARC_KEY);
                    setError(null);
                    setChainMenuOpen(false);
                  }}
                  className={`flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition-colors ${
                    isArcTarget
                      ? "bg-[#EEF3FF] text-[#0B1E3F]"
                      : "text-[#3E4A6B] hover:bg-[#F7F8FB]"
                  }`}
                >
                  <Image
                    src="/chain-logos/arc.svg"
                    alt=""
                    width={18}
                    height={18}
                    unoptimized
                    className="h-[18px] w-[18px] shrink-0 object-contain"
                  />
                  <span className="min-w-0 flex-1 truncate">
                    {SETTLEMENT_CHAIN_LABEL}
                  </span>
                  {isArcTarget && (
                    <Check
                      size={13}
                      strokeWidth={3}
                      className="shrink-0 text-[#2A5CE6]"
                    />
                  )}
                </button>
                {BRIDGE_SOURCE_CHAINS.map((option) => {
                  const selected = option.chain === targetKey;
                  return (
                    <button
                      key={option.chain}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => {
                        setTargetKey(option.chain);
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

      {walletUnsupported && (
        <p className="rounded-xl border border-amber-200/70 bg-amber-50/70 px-3 py-2 text-[11px] leading-relaxed text-amber-900">
          Your wallet is on an unsupported network. Choose a supported network
          above to continue.
        </p>
      )}

      <div className="rounded-xl border border-[#E5E9F2] bg-[#FBFCFE] p-3.5 text-[13px]">
        <div className="flex justify-between gap-4 text-[#5B6B85]">
          <span>Invoice amount</span>
          <span className="tabular-nums">{invoiceDisplay} USDC</span>
        </div>
        {targetSource && (
          <div className="mt-2 flex justify-between gap-4 text-[#5B6B85]">
            <span>Bridge fee (est.)</span>
            <span className="tabular-nums">
              {feeError ? (
                "Unavailable"
              ) : feeLoading || feeUnits === null ? (
                <span className="inline-flex items-center gap-1 text-[#7C8CA6]">
                  <Loader2 size={11} className="animate-spin" aria-hidden="true" />
                  Estimating…
                </span>
              ) : (
                <>+ {formatUsdcUnits(feeUnits)} USDC</>
              )}
            </span>
          </div>
        )}
        <div className="mt-2.5 flex justify-between gap-4 border-t border-dashed border-[#E5E9F2] pt-2.5 font-semibold text-[#0B1E3F]">
          <span>You pay</span>
          <span className="tabular-nums">
            {youPayDisplay}
            {targetSource && feeLoading ? " + fee" : ""}
          </span>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-100 bg-red-50 px-3.5 py-2.5 text-xs leading-relaxed text-red-700"
        >
          {error}
        </div>
      )}

      {feeError && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-red-100 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
          <span>Couldn&apos;t estimate the bridge fee.</span>
          <button
            type="button"
            onClick={() => {
              setFeeState(null);
              setFeeNonce((n) => n + 1);
            }}
            className="inline-flex shrink-0 items-center gap-1 font-semibold hover:underline"
          >
            <RotateCw size={12} aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      <button
        type="button"
        onClick={handlePay}
        disabled={!canPay}
        className="btn-3d w-full"
        style={PRIMARY_BTN_STYLE}
      >
        {!targetKey
          ? "Choose a network"
          : needsSwitch && targetLabel
            ? `Switch to ${targetLabel} & pay`
            : `Pay ${youPayDisplay}`}
      </button>

      <p className="text-center text-[11px] leading-relaxed text-[#7C8CA6]">
        USDC is delivered to the merchant on {SETTLEMENT_CHAIN_LABEL}. Any
        network or bridge fee is shown above and confirmed in your wallet
        before you pay.
      </p>
    </div>
  );
}
