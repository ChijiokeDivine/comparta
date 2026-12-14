"use client";

// app/(app)/wallet/chat/ChatClient.tsx
//
// Wallet chat UI. Conversations are kept in sessionStorage (per browser tab)
// so navigating to an invoice and back doesn't lose the thread. Write actions
// are rendered as an explicit confirmation card; nothing moves until the user
// confirms.

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Landmark,
  Link2,
  Loader2,
  Plus,
  ReceiptText,
  RefreshCw,
  Send,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Wallet,
  X,
} from "lucide-react";
import type {
  ChatBlock,
  ChartSpec,
  ChatMessageDTO,
  ChatPendingAction,
} from "@/lib/chat/types";

const STORAGE_KEY = "comparta.wallet.chat.v1";

interface Props {
  buckets: { name: string; balance: string }[];
  contacts: string[];
  hasBankAccounts: boolean;
}

interface PendingState {
  actions: ChatPendingAction[];
  confirmationId: string;
  /** Server-signed proof of the previewed actions. */
  token: string;
}

type ApiPayload =
  | { mode: "plan"; messages: { role: "user" | "assistant"; content: string }[] }
  | { mode: "execute"; confirmationId: string; confirmationToken: string };

export default function ChatClient({ buckets, contacts, hasBankAccounts }: Props) {
  const [messages, setMessages] = useState<ChatMessageDTO[]>([]);
  const [pending, setPending] = useState<PendingState | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const busyRef = useRef(false);

  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as { messages?: ChatMessageDTO[]; pending?: PendingState | null };
        // Loading persisted thread on mount is the intended use of this effect.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        if (Array.isArray(saved.messages)) setMessages(saved.messages);
        if (
          saved.pending?.actions?.length &&
          saved.pending.confirmationId &&
          saved.pending.token
        ) {
          setPending(saved.pending);
        }
      }
    } catch {
      // Corrupt/blocked storage just means a fresh thread.
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ messages, pending }));
    } catch {
      // Storage unavailable - chat still works for this render.
    }
  }, [messages, pending, hydrated]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [messages, pending, busy]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [text]);

  function markBusy(value: boolean) {
    busyRef.current = value;
    setBusy(value);
  }

  function append(message: ChatMessageDTO) {
    setMessages((prev) => [...prev, message]);
  }

  function userMessage(content: string): ChatMessageDTO {
    return {
      id: crypto.randomUUID(),
      role: "user",
      content,
      ts: new Date().toISOString(),
    };
  }

  async function callApi(payload: ApiPayload): Promise<ChatMessageDTO> {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? "The assistant couldn't answer that.");
    if (!data.message) throw new Error("The assistant returned an empty response.");
    return data.message as ChatMessageDTO;
  }

  async function sendPlan(raw: string) {
    const content = raw.trim();
    if (!content || busyRef.current) return;

    setError(null);
    setText("");
    setPending(null);
    const nextMessages = [...messages, userMessage(content)];
    setMessages(nextMessages);
    markBusy(true);

    try {
      const reply = await callApi({
        mode: "plan",
        messages: nextMessages.map((m) => ({ role: m.role, content: m.content })),
      });
      append(reply);
      if (reply.pending?.length && reply.confirmationId && reply.confirmationToken) {
        setPending({
          actions: reply.pending,
          confirmationId: reply.confirmationId,
          token: reply.confirmationToken,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      markBusy(false);
    }
  }

  async function confirmPending() {
    if (!pending || busyRef.current) return;
    setError(null);
    markBusy(true);
    append(userMessage("Confirm"));
    try {
      const reply = await callApi({
        mode: "execute",
        confirmationId: pending.confirmationId,
        confirmationToken: pending.token,
      });
      append(reply);
      setPending(null);
      if (reply.pending?.length && reply.confirmationId && reply.confirmationToken) {
        setPending({
          actions: reply.pending,
          confirmationId: reply.confirmationId,
          token: reply.confirmationToken,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "The actions could not be completed.");
    } finally {
      markBusy(false);
    }
  }

  function cancelPending() {
    append(userMessage("Cancel"));
    append({
      id: crypto.randomUUID(),
      role: "assistant",
      content: "Cancelled — nothing was carried out.",
      ts: new Date().toISOString(),
    });
    setPending(null);
    setError(null);
  }

  async function sendText(raw: string) {
    const content = raw.trim();
    if (!content || busyRef.current) return;

    if (pending) {
      if (/^(yes|yep|yeah|ok|okay|sure|confirm|confirmed|do it|go ahead|proceed|send it|yes please)[\s!.]*$/i.test(content)) {
        setText("");
        await confirmPending();
        return;
      }
      if (/^(no|nope|cancel|stop|don'?t|do not|cancel that|cancel it)[\s!.]*$/i.test(content)) {
        setText("");
        cancelPending();
        return;
      }
    }

    await sendPlan(content);
  }

  function reset() {
    if (busy) return;
    setMessages([]);
    setPending(null);
    setError(null);
    setText("");
    window.sessionStorage.removeItem(STORAGE_KEY);
    inputRef.current?.focus();
  }

  const suggestions = buildSuggestions(buckets, contacts, hasBankAccounts);

  if (!hydrated) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center" role="status" aria-label="Loading chat">
        <Loader2 className="h-5 w-5 animate-spin text-[#7C8CA6]" />
      </div>
    );
  }

  const composer = (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void sendText(text);
      }}
      className="overflow-hidden rounded-2xl border border-[#E6E8ED] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04),0_10px_30px_-20px_rgba(15,23,42,0.25)] transition-colors focus-within:border-[#C7D6F5]"
    >
      <div className="flex items-center justify-between gap-2 border-b border-[#EDEFF3] bg-[#FAFAFB] px-3.5 py-2.5">
        <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#5A6373]">
          <Wallet size={14} className="text-[#8A93A2]" />
          All accounts
        </span>
        <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#5A6373]">
          <Sparkles size={14} className="text-[#8A93A2]" />
          Auto routing
          <ChevronDown size={13} className="text-[#8A93A2]" />
        </span>
      </div>
      <textarea
        ref={inputRef}
        rows={1}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void sendText(text);
          }
        }}
        placeholder={pending ? "Confirm, cancel, or ask something else…" : "Ask Comparta anything"}
        className="block max-h-[180px] min-h-[76px] w-full resize-none bg-transparent px-4 pb-2 pt-4 text-[15px] leading-6 text-[#0B1E3F] outline-none placeholder:text-[#A0AEC0]"
      />
      <div className="flex items-center justify-between gap-2 px-3 pb-3">
        <span className="inline-flex items-center gap-1 pl-1 text-[11.5px] text-[#8A93A2]">
          <Plus size={13} /> 1 source
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Options"
            onClick={() => inputRef.current?.focus()}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#8A93A2] transition-colors hover:bg-[#F3F4F7] hover:text-[#5A6373]"
          >
            <SlidersHorizontal size={16} />
          </button>
          <button
            type="submit"
            disabled={busy || !text.trim()}
            aria-label="Send message"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#1F2430] text-white transition-colors hover:bg-black disabled:cursor-not-allowed disabled:bg-[#C6CAD2]"
          >
            {busy ? <Loader2 size={15} className="animate-spin" /> : <ArrowUp size={16} />}
          </button>
        </div>
      </div>
    </form>
  );

  if (messages.length === 0) {
    return (
      <div className="flex min-h-[calc(100vh-9rem)] flex-col items-center justify-center rounded-2xl border border-[#E5E9F2] bg-white px-4 py-12 sm:px-6">
        <div className="w-full max-w-[620px]">
          <div className="text-center">
            <p className="text-[10px] font-semibold uppercase tracking-[0.24em] text-[#A2A9B6]">
              New thread
            </p>
            <h1 className="mt-3 font-serif text-[28px] leading-[1.15] text-[#1A1A1E] sm:text-[34px]">
              What are we working on?
            </h1>
          </div>

          <div className="mt-8">{composer}</div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {suggestions.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                disabled={busy}
                onClick={() => void sendText(suggestion)}
                className="inline-flex max-w-[220px] items-center gap-1.5 rounded-lg border border-[#E6E8ED] bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#5A6373] transition-colors hover:border-[#D5DAE2] hover:bg-[#FAFAFB] disabled:opacity-50"
              >
                <SuggestionIcon text={suggestion} size={13} />
                <span className="truncate">{suggestion}</span>
              </button>
            ))}
          </div>

          <p className="mt-7 text-center text-[11px] leading-relaxed text-[#A2A9B6]">
            Answers are grounded in your workspace data. You remain responsible for verifying
            every result.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-[calc(100vh-9rem)] min-h-[520px] flex-col overflow-hidden rounded-2xl border border-[#E5E9F2] bg-white">
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[#E5E9F2] px-4 py-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#2A5CE6]">
            <Sparkles size={18} />
          </span>
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold text-[#0B1E3F]">Wallet assistant</h1>
            <p className="truncate text-[11px] text-[#7C8CA6]">
              Send money, invoice, analyse transfers — with confirmation.
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Link
            href="/wallet"
            className="hidden items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#3E4A6B] transition-colors hover:bg-[#F2F4F8] sm:inline-flex"
          >
            <Wallet size={14} /> Wallet
          </Link>
          <button
            type="button"
            onClick={reset}
            disabled={busy || messages.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#3E4A6B] transition-colors hover:bg-[#F2F4F8] disabled:opacity-40"
          >
            <Trash2 size={14} /> New
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">
        <ol className="mx-auto max-w-3xl space-y-7">
          {messages.map((message) => (
            <li
              key={message.id}
              className={message.role === "user" ? "flex justify-end" : "flex gap-3"}
            >
              {message.role === "assistant" && (
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#F2F4F8] text-[#3E4A6B]">
                  <Sparkles size={14} />
                </span>
              )}
              <div className={message.role === "user" ? "max-w-[85%]" : "min-w-0 flex-1"}>
                {message.role === "user" ? (
                  <div className="rounded-2xl rounded-tr-md bg-[#0B1E3F] px-3.5 py-2.5 text-sm leading-6 text-white">
                    <p className="whitespace-pre-wrap break-words">{message.content}</p>
                  </div>
                ) : (
                  <div className="min-w-0">
                    {message.content && <MarkdownText text={message.content} />}
                    {message.chart && <ChartCard chart={message.chart} />}
                    {message.blocks && message.blocks.length > 0 && (
                      <div className="mt-3 space-y-2.5">
                        {message.blocks.map((block, index) => (
                          <BlockCard key={`${message.id}:${index}`} block={block} />
                        ))}
                      </div>
                    )}
                    <p className="mt-1.5 text-[10px] text-[#A0AEC0]">{timeOf(message.ts)}</p>
                  </div>
                )}
                {message.role === "user" && (
                  <p className="mt-1 text-right text-[10px] text-[#A0AEC0]">{timeOf(message.ts)}</p>
                )}
              </div>
            </li>
          ))}
        </ol>

        {pending && <PendingCard pending={pending} busy={busy} onConfirm={confirmPending} onCancel={cancelPending} />}

        {busy && (
          <div className="mx-auto mt-5 flex max-w-3xl items-center gap-2 text-xs text-[#7C8CA6]">
            <Loader2 size={14} className="animate-spin" />
            {pending ? "Carrying out your confirmed actions…" : "Thinking…"}
          </div>
        )}

        {error && (
          <div className="mx-auto mt-4 flex max-w-3xl items-start gap-2 rounded-xl border border-red-100 bg-red-50 px-3.5 py-2.5 text-xs leading-relaxed text-red-700">
            <CircleAlert size={14} className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div ref={bottomRef} className="h-2" />
      </div>

      <div className="shrink-0 border-t border-[#EEF0F3] bg-white px-3 py-3 sm:px-6">
        <div className="mx-auto max-w-[720px]">{composer}</div>
      </div>
    </div>
  );
}

function buildSuggestions(
  buckets: { name: string; balance: string }[],
  contacts: string[],
  hasBankAccounts: boolean
): string[] {
  const suggestions: string[] = [];
  if (contacts.length > 0) suggestions.push(`Send $10 to ${contacts[0]}`);
  suggestions.push("Plot my spending this month");
  suggestions.push("Show my last 5 transfers");
  if (buckets.length > 1) suggestions.push(`Show my ${buckets[0].name} balance`);
  else suggestions.push("Create a $50 invoice due in 7 days");
  if (hasBankAccounts) suggestions.push("Send $2 to 9037283906 Opay");
  return suggestions.slice(0, 4);
}

function SuggestionIcon({ text, size = 15 }: { text: string; size?: number }) {
  if (/plot|chart|spending/i.test(text)) return <Sparkles size={size} />;
  if (/invoice/i.test(text)) return <ReceiptText size={size} />;
  if (/balance|wallet/i.test(text)) return <Wallet size={size} />;
  if (/bank|opay|transfer/i.test(text)) return <Landmark size={size} />;
  return <Send size={size} />;
}

function timeOf(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function MarkdownText({ text }: { text: string }) {
  const lines = text.split("\n");
  const nodes: ReactNode[] = [];
  let list: string[] = [];

  const flushList = (key: number) => {
    if (list.length === 0) return;
    nodes.push(
      <ul key={`ul-${key}`} className="my-1.5 list-disc space-y-0.5 pl-5">
        {list.map((item, index) => (
          <li key={index}>{inline(item)}</li>
        ))}
      </ul>
    );
    list = [];
  };

  lines.forEach((line, index) => {
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (bullet || numbered) {
      list.push((bullet ?? numbered)?.[1] ?? "");
      return;
    }
    flushList(index);
    if (!line.trim()) return;
    nodes.push(
      <p key={`p-${index}`} className="my-1.5 first:mt-0 last:mb-0">
        {inline(line)}
      </p>
    );
  });
  flushList(lines.length);

  return <div className="text-sm leading-6 text-[#0B1E3F]">{nodes}</div>;
}

function inline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const token = match[0];
    if (token.startsWith("**")) {
      nodes.push(
        <strong key={key++} className="font-semibold">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith("`")) {
      nodes.push(
        <code key={key++} className="rounded bg-[#F2F4F8] px-1 py-0.5 font-mono text-[12px]">
          {token.slice(1, -1)}
        </code>
      );
    } else {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (link) {
        const external = /^https?:/i.test(link[2]);
        nodes.push(
          <a
            key={key++}
            href={link[2]}
            target={external ? "_blank" : undefined}
            rel={external ? "noreferrer noopener" : undefined}
            className="font-medium text-[#2A5CE6] underline decoration-[#2A5CE6]/30 underline-offset-2"
          >
            {link[1]}
          </a>
        );
      } else {
        nodes.push(token);
      }
    }
    last = match.index + token.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function CardShell({
  icon,
  title,
  subtitle,
  badge,
  href,
  children,
}: {
  icon: ReactNode;
  title: string;
  subtitle?: string;
  badge?: ReactNode;
  href?: string;
  children?: ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-[#E5E9F2] bg-white">
      <div className="flex items-start gap-3 px-3.5 py-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#EEF2FF] text-[#2A5CE6]">
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="min-w-0 truncate text-sm font-semibold text-[#0B1E3F]">{title}</p>
            {badge}
          </div>
          {subtitle && <p className="mt-0.5 truncate text-xs text-[#7C8CA6]">{subtitle}</p>}
        </div>
        {href && (
          <Link
            href={href}
            className="mt-1 inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-[#2A5CE6] hover:underline"
          >
            Open <ChevronRight size={12} />
          </Link>
        )}
      </div>
      {children}
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const tone = /PAID|CONFIRMED|COMPLETED|ACTIVE/i.test(status)
    ? "bg-emerald-50 text-emerald-700"
    : /FAILED|ERROR|VOID|EXPIRED/i.test(status)
      ? "bg-red-50 text-red-700"
      : /PENDING|PROCESSING|SENT|VIEWED|PAUSED|OVERDUE|DRAFT/i.test(status)
        ? "bg-amber-50 text-amber-700"
        : "bg-[#F2F4F8] text-[#3E4A6B]";
  return (
    <span className={`rounded-full px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wide ${tone}`}>
      {status.replaceAll("_", " ")}
    </span>
  );
}

function BlockCard({ block }: { block: ChatBlock }) {
  switch (block.kind) {
    case "transfer":
      return (
        <CardShell
          icon={<Send size={16} />}
          title={`${block.amount} USDC sent`}
          subtitle={`To ${block.to}${block.memo ? ` · ${block.memo}` : ""}`}
          badge={<StatusPill status="CONFIRMED" />}
          href={block.link}
        >
          <div className="grid grid-cols-2 gap-3 border-t border-[#F2F4F8] px-3.5 py-3 text-xs">
            <Meta label="Network" value={prettyChain(block.chain)} />
            <Meta label="Time" value={formatDate(block.createdAt)} />
            {block.txHash && <Meta label="Transaction" value={truncate(block.txHash)} mono />}
            {block.explorerUrl && (
              <a
                href={block.explorerUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="self-end text-[11px] font-semibold text-[#2A5CE6] hover:underline"
              >
                View on explorer
              </a>
            )}
          </div>
        </CardShell>
      );

    case "bank_transfer":
      return (
        <CardShell
          icon={<Landmark size={16} />}
          title={`${block.amount} USDC → naira payout`}
          subtitle={`${block.accountName ?? "Beneficiary"} · ${block.bankName ?? "Bank"} ${block.accountNumberMasked ?? ""}`}
          badge={<StatusPill status={block.status} />}
          href={block.link}
        >
          <div className="grid grid-cols-2 gap-3 border-t border-[#F2F4F8] px-3.5 py-3 text-xs">
            <Meta label="Payout" value={block.fiatAmount ? `₦${formatNumber(block.fiatAmount)}` : "—"} />
            <Meta label="Rate" value={block.rate ? `₦${formatNumber(block.rate)} / USDC` : "—"} />
            <Meta label="Order" value={block.orderId.slice(0, 10)} mono />
            <Meta label="Status" value={block.status.toLowerCase()} />
          </div>
        </CardShell>
      );

    case "invoice":
      return (
        <CardShell
          icon={<ReceiptText size={16} />}
          title={`Invoice · ${block.total} ${block.currency}`}
          subtitle={`${block.recipientIdentifier}${block.recipientEmail ? ` · ${block.recipientEmail}` : ""}`}
          badge={<StatusPill status={block.status} />}
          href={block.link}
        >
          <div className="grid grid-cols-2 gap-3 border-t border-[#F2F4F8] px-3.5 py-3 text-xs">
            <Meta label="Due" value={formatDate(block.dueDate)} />
            <Meta label="Description" value={block.description ?? "—"} />
            {block.publicUrl && (
              <a
                href={block.publicUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="col-span-2 inline-flex items-center gap-1 text-[11px] font-semibold text-[#2A5CE6] hover:underline"
              >
                <Link2 size={12} /> Open customer invoice page
              </a>
            )}
          </div>
        </CardShell>
      );

    case "payment_link":
      return (
        <CardShell
          icon={<Link2 size={16} />}
          title={`${block.amount ? `${block.amount} USDC` : "Open amount"} payment link`}
          subtitle={block.description ?? `/pay/${block.slug}`}
          badge={<StatusPill status={block.status} />}
          href={block.link}
        >
          <div className="border-t border-[#F2F4F8] px-3.5 py-3">
            <p className="break-all text-xs font-medium text-[#2A5CE6]">{block.url}</p>
            <Link
              href={block.link}
              className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#3E4A6B] hover:underline"
            >
              Manage link <ChevronRight size={12} />
            </Link>
          </div>
        </CardShell>
      );

    case "transfer_history":
      return <TransferHistoryCard block={block} />;

    case "wallet":
      return (
        <CardShell icon={<Wallet size={16} />} title={`${block.total} USDC total`} subtitle={`${block.buckets.length} buckets`} href={block.link}>
          <div className="divide-y divide-[#F2F4F8] border-t border-[#F2F4F8]">
            {block.buckets.map((bucket) => (
              <div key={bucket.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                <span className="truncate font-medium text-[#3E4A6B]">{bucket.name}</span>
                <span className="shrink-0 font-semibold tabular-nums text-[#0B1E3F]">{bucket.balance} USDC</span>
              </div>
            ))}
          </div>
        </CardShell>
      );

    case "contacts":
      return (
        <CardShell icon={<Send size={16} />} title="Contacts" subtitle={`${block.contacts.length} shown`} href={block.link}>
          <div className="divide-y divide-[#F2F4F8] border-t border-[#F2F4F8]">
            {block.contacts.map((contact) => (
              <div key={contact.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                <span className="min-w-0">
                  <span className="block truncate font-medium text-[#0B1E3F]">{contact.displayName}</span>
                  <span className="block truncate font-mono text-[10px] text-[#7C8CA6]">{contact.identifier}</span>
                </span>
                <span className="shrink-0 rounded-full bg-[#F2F4F8] px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-[#7C8CA6]">
                  {contact.identifierType}
                </span>
              </div>
            ))}
          </div>
        </CardShell>
      );

    case "invoice_list":
      return (
        <CardShell icon={<ReceiptText size={16} />} title="Invoices" subtitle={`${block.invoices.length} shown`} href={block.link}>
          <div className="divide-y divide-[#F2F4F8] border-t border-[#F2F4F8]">
            {block.invoices.map((invoice) => (
              <Link
                key={invoice.id}
                href={`/invoices/${invoice.id}`}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs transition-colors hover:bg-[#FAFBFE]"
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium text-[#0B1E3F]">{invoice.recipientIdentifier}</span>
                  <span className="block text-[10px] text-[#7C8CA6]">Due {formatDate(invoice.dueDate)}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block font-semibold tabular-nums text-[#0B1E3F]">
                    {invoice.total} {invoice.currency}
                  </span>
                  <StatusPill status={invoice.status} />
                </span>
              </Link>
            ))}
          </div>
        </CardShell>
      );

    case "payment_link_list":
      return (
        <CardShell icon={<Link2 size={16} />} title="Payment links" subtitle={`${block.links.length} shown`} href={block.link}>
          <div className="divide-y divide-[#F2F4F8] border-t border-[#F2F4F8]">
            {block.links.map((link) => (
              <Link
                key={link.id}
                href={`/payment-links/${link.id}`}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs transition-colors hover:bg-[#FAFBFE]"
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium text-[#0B1E3F]">
                    {link.amount ? `${link.amount} USDC` : "Open amount"}
                  </span>
                  <span className="block truncate text-[10px] text-[#7C8CA6]">{link.description ?? `/pay/${link.slug}`}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block tabular-nums text-[#3E4A6B]">{link.useCount} used</span>
                  <StatusPill status={link.status} />
                </span>
              </Link>
            ))}
          </div>
        </CardShell>
      );

    case "bank_accounts":
      return (
        <CardShell icon={<Landmark size={16} />} title="Bank beneficiaries" subtitle={`${block.accounts.length} saved`} href={block.link}>
          <div className="divide-y divide-[#F2F4F8] border-t border-[#F2F4F8]">
            {block.accounts.map((account) => (
              <div key={account.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                <span className="min-w-0">
                  <span className="block truncate font-medium text-[#0B1E3F]">{account.accountName}</span>
                  <span className="block text-[10px] text-[#7C8CA6]">{account.bankName}</span>
                </span>
                <span className="shrink-0 font-mono text-[11px] text-[#3E4A6B]">{account.accountNumberMasked}</span>
              </div>
            ))}
          </div>
        </CardShell>
      );

    case "error":
      return (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-100 bg-red-50 px-3.5 py-3 text-xs text-red-700">
          <CircleAlert size={15} className="mt-0.5 shrink-0" />
          <span className="min-w-0">
            <span className="block font-semibold">{block.title}</span>
            <span className="mt-0.5 block leading-relaxed">{block.message}</span>
          </span>
        </div>
      );
  }
}

function TransferHistoryCard({ block }: { block: Extract<ChatBlock, { kind: "transfer_history" }> }) {
  return (
    <CardShell
      icon={<RefreshCw size={16} />}
      title="Transfer history"
      subtitle={`${block.count} transfer${block.count === 1 ? "" : "s"} · ${block.totalIn} in · ${block.totalOut} out`}
      href={block.link}
    >
      {block.transactions.length > 0 ? (
        <div className="overflow-x-auto border-t border-[#F2F4F8]">
          <table className="w-full min-w-[560px] border-collapse text-left text-[11px]">
            <thead>
              <tr className="bg-[#FBFBFD] text-[10px] uppercase tracking-wide text-[#7C8CA6]">
                <th className="px-3.5 py-2 font-medium">Date</th>
                <th className="px-3 py-2 font-medium">Direction</th>
                <th className="px-3 py-2 font-medium">Counterparty</th>
                <th className="px-3 py-2 text-right font-medium">Amount</th>
                <th className="px-3.5 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {block.transactions.map((tx) => (
                <tr key={tx.id} className="border-t border-[#F2F4F8]">
                  <td className="whitespace-nowrap px-3.5 py-2 text-[#3E4A6B]">{formatDateShort(tx.createdAt)}</td>
                  <td className="px-3 py-2">
                    <span className={tx.direction === "IN" ? "font-semibold text-emerald-600" : "font-semibold text-[#0B1E3F]"}>
                      {tx.direction === "IN" ? "Received" : "Sent"}
                    </span>
                  </td>
                  <td className="max-w-[170px] truncate px-3 py-2 font-mono text-[10px] text-[#7C8CA6]" title={tx.counterpartyAddress}>
                    {truncate(tx.counterpartyAddress)}
                    {tx.memo ? <span className="block truncate font-sans text-[10px] text-[#A0AEC0]">{tx.memo}</span> : null}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums text-[#0B1E3F]">
                    {tx.amount} USDC
                  </td>
                  <td className="px-3.5 py-2">
                    <StatusPill status={tx.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="border-t border-[#F2F4F8] px-3.5 py-3 text-xs text-[#7C8CA6]">
          No individual rows to show — see the chart above or open the full history.
        </p>
      )}
    </CardShell>
  );
}

function Meta({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="text-[10px] font-medium uppercase tracking-wide text-[#A0AEC0]">{label}</p>
      <p className={`mt-0.5 truncate text-[#3E4A6B] ${mono ? "font-mono text-[10px]" : "text-xs"}`} title={value}>
        {value}
      </p>
    </div>
  );
}

function PendingCard({
  pending,
  busy,
  onConfirm,
  onCancel,
}: {
  pending: PendingState;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="mx-auto mt-6 max-w-3xl rounded-2xl border border-[#C7D6F5] bg-[#F7FAFF] p-4">
      <div className="flex items-start gap-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#EEF2FF] text-[#2A5CE6]">
          <Check size={15} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-[#0B1E3F]">Confirm these actions</p>
          <p className="mt-0.5 text-[11px] text-[#7C8CA6]">
            Nothing runs until you confirm. You can cancel or rephrase first.
          </p>
          <ol className="mt-3 space-y-1.5">
            {pending.actions.map((action, index) => (
              <li key={`${action.tool}:${index}`} className="flex items-start gap-2 text-xs text-[#3E4A6B]">
                <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-white text-[9px] font-semibold text-[#2A5CE6]">
                  {index + 1}
                </span>
                <span className="min-w-0">{action.summary}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>
      <div className="mt-3 flex items-center justify-end gap-2 pl-10">
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-[#3E4A6B] transition-colors hover:bg-white disabled:opacity-40"
        >
          <X size={13} /> Cancel
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#2A5CE6] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#2450d1] disabled:opacity-50"
        >
          {busy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Confirm
        </button>
      </div>
    </div>
  );
}

function ChartCard({ chart }: { chart: ChartSpec }) {
  if (chart.labels.length === 0) {
    return (
      <div className="mt-3 rounded-xl border border-[#E5E9F2] bg-white px-3.5 py-3 text-xs text-[#7C8CA6]">
        {chart.title}: no confirmed transfers in that period.
      </div>
    );
  }

  const width = 680;
  const height = 250;
  const padding = { top: 24, right: 14, bottom: 40, left: 46 };
  const plotW = width - padding.left - padding.right;
  const plotH = height - padding.top - padding.bottom;
  const allValues = chart.series.flatMap((series) => series.values);
  const max = Math.max(1, ...allValues);
  const roundedMax = niceMax(max);
  const colors = ["#2A5CE6", "#10B981", "#F59E0B"];
  const groupW = plotW / chart.labels.length;
  const barW = Math.max(3, (groupW * 0.62) / chart.series.length);
  const labelStep = Math.max(1, Math.ceil(chart.labels.length / 8));

  const y = (value: number) => padding.top + plotH - (value / roundedMax) * plotH;

  return (
    <div className="mt-3 overflow-hidden rounded-xl border border-[#E5E9F2] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 pt-3">
        <p className="text-xs font-semibold text-[#0B1E3F]">{chart.title}</p>
        <div className="flex items-center gap-3">
          {chart.series.map((series, index) => (
            <span key={series.name} className="inline-flex items-center gap-1 text-[10px] text-[#7C8CA6]">
              <span className="h-1.5 w-3 rounded-full" style={{ backgroundColor: colors[index % colors.length] }} />
              {series.name}
            </span>
          ))}
        </div>
      </div>
      <div className="overflow-x-auto px-2 pb-2">
        <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full min-w-[420px]" role="img" aria-label={chart.title}>
          {[0, 0.25, 0.5, 0.75, 1].map((fraction) => {
            const value = roundedMax * fraction;
            const yPos = y(value);
            return (
              <g key={fraction}>
                <line x1={padding.left} y1={yPos} x2={width - padding.right} y2={yPos} stroke="#EEF2F6" strokeWidth={1} />
                <text x={padding.left - 8} y={yPos + 3} textAnchor="end" fontSize={9} fill="#A0AEC0">
                  {compactMoney(value)}
                </text>
              </g>
            );
          })}

          {chart.type === "bar"
            ? chart.labels.map((label, labelIndex) => {
                const groupStart = padding.left + labelIndex * groupW;
                return (
                  <g key={`${label}:${labelIndex}`}>
                    {chart.series.map((series, seriesIndex) => {
                      const value = series.values[labelIndex] ?? 0;
                      const barH = (value / roundedMax) * plotH;
                      const xPos = groupStart + groupW * 0.19 + seriesIndex * barW;
                      return (
                        <rect
                          key={series.name}
                          x={xPos}
                          y={padding.top + plotH - barH}
                          width={Math.max(2, barW - 2)}
                          height={barH}
                          rx={2}
                          fill={colors[seriesIndex % colors.length]}
                          opacity={0.9}
                        >
                          <title>{`${label} · ${series.name}: ${chart.valuePrefix ?? ""}${formatNumber(value.toFixed(2))}`}</title>
                        </rect>
                      );
                    })}
                    {labelIndex % labelStep === 0 && (
                      <text
                        x={groupStart + groupW / 2}
                        y={height - padding.bottom + 14}
                        textAnchor="middle"
                        fontSize={9}
                        fill="#7C8CA6"
                      >
                        {shortLabel(label)}
                      </text>
                    )}
                  </g>
                );
              })
            : chart.series.map((series, seriesIndex) => {
                const points = series.values.map((value, index) => {
                  const xPos = padding.left + groupW * index + groupW / 2;
                  return `${xPos},${y(value)}`;
                });
                return (
                  <g key={series.name}>
                    <polyline
                      points={points.join(" ")}
                      fill="none"
                      stroke={colors[seriesIndex % colors.length]}
                      strokeWidth={2.5}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                    {series.values.map((value, index) => (
                      <circle
                        key={index}
                        cx={padding.left + groupW * index + groupW / 2}
                        cy={y(value)}
                        r={2.5}
                        fill={colors[seriesIndex % colors.length]}
                      >
                        <title>{`${chart.labels[index]} · ${series.name}: ${chart.valuePrefix ?? ""}${formatNumber(value.toFixed(2))}`}</title>
                      </circle>
                    ))}
                  </g>
                );
              })}

          {chart.type === "line" &&
            chart.labels.map((label, index) =>
              index % labelStep === 0 ? (
                <text
                  key={label}
                  x={padding.left + groupW * index + groupW / 2}
                  y={height - padding.bottom + 14}
                  textAnchor="middle"
                  fontSize={9}
                  fill="#7C8CA6"
                >
                  {shortLabel(label)}
                </text>
              ) : null
            )}
        </svg>
      </div>
    </div>
  );
}

function niceMax(value: number): number {
  const exponent = Math.floor(Math.log10(value || 1));
  const base = 10 ** exponent;
  const normalized = value / base;
  const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return step * base;
}

function compactMoney(value: number): string {
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}m`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}k`;
  return `$${value.toFixed(value >= 10 ? 0 : 1)}`;
}

function shortLabel(label: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(label)) return label.slice(5);
  if (/^\d{4}-\d{2}$/.test(label)) return label.slice(2);
  return label;
}

function formatNumber(value: string): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return value;
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function formatDateShort(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

function truncate(value: string, start = 8, end = 6): string {
  if (value.length <= start + end + 2) return value;
  return `${value.slice(0, start)}…${value.slice(-end)}`;
}

function prettyChain(chain: string): string {
  if (chain === "ARC_TESTNET") return "Arc testnet";
  if (chain === "ARC_MAINNET") return "Arc";
  return chain.replaceAll("_", " ").toLowerCase();
}
