"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { LucideIcon } from "lucide-react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Info,
  Loader2,
  Mail,
  MailCheck,
  Megaphone,
  MessageCircle,
  RotateCcw,
  Save,
  Send,
  Sparkles,
  Users,
} from "lucide-react";
import {
  DEFAULT_TEMPLATES,
  MAX_EMAIL_RECIPIENTS,
  PERSONALIZATION_TOKENS,
  TEMPLATE_KEYS,
  TEMPLATE_META,
  buildCampaignEmailHtml,
  buildPersonalization,
  isEligibleForTemplate,
  normalizeCopy,
  validateTemplateCopy,
  type CampaignAudienceFilters,
  type CampaignAudienceSummary,
  type CampaignRecipientView,
  type CampaignSendMode,
  type CampaignSendResult,
  type CampaignTemplate,
  type EmailTemplateCopy,
  type TemplateKey,
} from "@/lib/campaigns/shared";
import { formatDate } from "@/lib/admin/format";
import { Badge, Card, EmptyState, SectionHeader } from "./ui";

const TEMPLATE_ICONS: Record<TemplateKey, LucideIcon> = {
  verification: MailCheck,
  announcement: Megaphone,
  conversational: MessageCircle,
  update: Sparkles,
};

const inputClass =
  "w-full rounded-[0.35rem] border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 outline-none transition placeholder:text-neutral-400 focus:border-[#2A5CE6] focus:ring-2 focus:ring-[#2A5CE6]/15";
const labelClass =
  "mb-1 block text-[11px] font-semibold uppercase tracking-wide text-neutral-500";
const subtleButtonClass =
  "inline-flex items-center justify-center gap-1.5 rounded-[0.35rem] border border-neutral-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-neutral-700 transition hover:border-neutral-500 disabled:cursor-not-allowed disabled:opacity-40";

type Draft = EmailTemplateCopy;

function pickDraft(template: EmailTemplateCopy): Draft {
  return {
    subject: template.subject,
    body: template.body,
    ctaLabel: template.ctaLabel,
    ctaUrl: template.ctaUrl,
  };
}

function buildDraftMap(
  templates: CampaignTemplate[]
): Record<TemplateKey, Draft> {
  const out = {} as Record<TemplateKey, Draft>;
  for (const key of TEMPLATE_KEYS) {
    out[key] = pickDraft(DEFAULT_TEMPLATES[key]);
  }
  for (const template of templates) {
    out[template.key] = pickDraft(template);
  }
  return out;
}

function sameDraft(a: Draft, b: Draft): boolean {
  return (
    a.subject === b.subject &&
    a.body === b.body &&
    a.ctaLabel === b.ctaLabel &&
    a.ctaUrl === b.ctaUrl
  );
}

const PREVIEW_SAMPLE: CampaignRecipientView = {
  id: "preview",
  name: "Ada Lovelace",
  email: "ada@example.com",
  emailVerified: true,
  orgName: "Comparta",
  country: null,
  accountType: null,
  createdAt: "",
};

function initialTemplateKey(
  filters: CampaignAudienceFilters,
  summary: CampaignAudienceSummary
): TemplateKey {
  if (filters.verified === "0") return "verification";
  if (filters.verified === "1") return "update";
  if (summary.verified === 0 && summary.unverified > 0) return "verification";
  return "update";
}

function activeFilterLabels(filters: CampaignAudienceFilters): string[] {
  const labels: string[] = [];
  if (filters.q) labels.push(`Search: “${filters.q}”`);
  if (filters.verified === "1") labels.push("Verified only");
  if (filters.verified === "0") labels.push("Unverified only");
  if (filters.accountType) {
    labels.push(
      filters.accountType.charAt(0) +
        filters.accountType.slice(1).toLowerCase()
    );
  }
  if (filters.country) labels.push(filters.country);
  return labels;
}

export default function CampaignWorkspace({
  recipients,
  totalRecipients,
  summary,
  filters,
  templates,
  appUrl,
  emailConfigured,
}: {
  recipients: CampaignRecipientView[];
  totalRecipients: number;
  summary: CampaignAudienceSummary;
  filters: CampaignAudienceFilters;
  templates: CampaignTemplate[];
  appUrl: string;
  emailConfigured: boolean;
}) {
  const router = useRouter();
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const sendingRef = useRef(false);

  const [templateKey, setTemplateKey] = useState<TemplateKey>(() =>
    initialTemplateKey(filters, summary)
  );
  const [drafts, setDrafts] = useState<Record<TemplateKey, Draft>>(() =>
    buildDraftMap(templates)
  );
  const [savedDrafts, setSavedDrafts] = useState<Record<TemplateKey, Draft>>(
    () => buildDraftMap(templates)
  );

  const [mode, setMode] = useState<CampaignSendMode>("audience");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{
    tone: "ok" | "err" | "info";
    text: string;
  } | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sendResult, setSendResult] = useState<CampaignSendResult | null>(null);

  const meta = TEMPLATE_META[templateKey];
  const current = drafts[templateKey] ?? pickDraft(DEFAULT_TEMPLATES[templateKey]);
  const saved =
    savedDrafts[templateKey] ?? pickDraft(DEFAULT_TEMPLATES[templateKey]);
  const dirty = !sameDraft(current, saved);
  const filterLabels = activeFilterLabels(filters);

  const recipientsById = useMemo(
    () => new Map(recipients.map((recipient) => [recipient.id, recipient])),
    [recipients]
  );

  const visibleEligible = useMemo(
    () =>
      recipients.filter((recipient) =>
        isEligibleForTemplate(templateKey, recipient.emailVerified)
      ),
    [recipients, templateKey]
  );

  const selectedRecipients = useMemo(
    () => recipients.filter((recipient) => selectedIds.has(recipient.id)),
    [recipients, selectedIds]
  );

  const eligibleSelected = useMemo(
    () =>
      selectedRecipients.filter((recipient) =>
        isEligibleForTemplate(templateKey, recipient.emailVerified)
      ),
    [selectedRecipients, templateKey]
  );

  const eligibleAudienceCount =
    templateKey === "verification" ? summary.unverified : summary.verified;
  const overAudienceLimit =
    mode === "audience" && eligibleAudienceCount > MAX_EMAIL_RECIPIENTS;
  const sendCount =
    mode === "audience" ? eligibleAudienceCount : eligibleSelected.length;

  const sampleRecipient = useMemo<CampaignRecipientView>(() => {
    return eligibleSelected[0] ?? visibleEligible[0] ?? PREVIEW_SAMPLE;
  }, [eligibleSelected, visibleEligible]);

  const previewVars = useMemo(
    () =>
      buildPersonalization(
        {
          name: sampleRecipient.name,
          email: sampleRecipient.email,
          orgName: sampleRecipient.orgName,
        },
        appUrl
      ),
    [sampleRecipient, appUrl]
  );

  const previewHtml = useMemo(
    () => buildCampaignEmailHtml(current, previewVars),
    [current, previewVars]
  );

  const saveIssues = useMemo(() => validateTemplateCopy(current), [current]);
  const sendCopyIssues = useMemo(
    () => validateTemplateCopy(current, { forSend: true }),
    [current]
  );

  let sendBlocker: string | null = null;
  if (!emailConfigured) {
    sendBlocker =
      "Email sending isn't configured. Add RESEND_API_KEY to the environment.";
  } else if (sendCopyIssues.length > 0) {
    sendBlocker = sendCopyIssues[0].message;
  } else if (sendCount === 0) {
    sendBlocker =
      mode === "audience"
        ? templateKey === "verification"
          ? "No unverified recipients match these filters."
          : "No verified recipients match these filters."
        : "Select at least one eligible recipient below.";
  } else if (overAudienceLimit) {
    sendBlocker = `This audience has ${eligibleAudienceCount} eligible recipients — over the ${MAX_EMAIL_RECIPIENTS}-email limit. Narrow your filters or pick recipients below.`;
  }

  const sampleName = sampleRecipient.name?.trim() || sampleRecipient.email;
  const ineligibleHint =
    templateKey === "verification"
      ? "Only unverified emails can receive this template."
      : "Only verified emails can receive this template.";

  function clearSendFeedback() {
    setConfirming(false);
    setSendError(null);
    setSendResult(null);
  }

  function updateDraft(patch: Partial<Draft>) {
    setDrafts((prev) => ({
      ...prev,
      [templateKey]: {
        ...(prev[templateKey] ?? pickDraft(DEFAULT_TEMPLATES[templateKey])),
        ...patch,
      },
    }));
    setSaveMessage(null);
    clearSendFeedback();
  }

  function chooseTemplate(next: TemplateKey) {
    if (next === templateKey || saving || sending) return;
    setTemplateKey(next);
    setSelectedIds((prev) => {
      const pruned = new Set<string>();
      for (const id of prev) {
        const recipient = recipientsById.get(id);
        if (
          recipient &&
          isEligibleForTemplate(next, recipient.emailVerified)
        ) {
          pruned.add(id);
        }
      }
      return pruned;
    });
    setSaveMessage(null);
    clearSendFeedback();
  }

  function changeMode(next: CampaignSendMode) {
    if (next === mode || sending) return;
    setMode(next);
    clearSendFeedback();
  }

  function toggleRecipient(recipient: CampaignRecipientView) {
    if (
      sending ||
      !isEligibleForTemplate(templateKey, recipient.emailVerified)
    ) {
      return;
    }
    setSelectedIds((prev) => {
      if (prev.has(recipient.id)) {
        const next = new Set(prev);
        next.delete(recipient.id);
        return next;
      }
      const otherVisibleSelected = recipients.filter(
        (row) => row.id !== recipient.id && prev.has(row.id)
      ).length;
      if (otherVisibleSelected >= MAX_EMAIL_RECIPIENTS) return prev;
      const next = new Set(prev);
      next.add(recipient.id);
      return next;
    });
    setMode("selected");
    clearSendFeedback();
  }

  function selectFirstEligible() {
    if (sending) return;
    setSelectedIds(
      new Set(visibleEligible.slice(0, MAX_EMAIL_RECIPIENTS).map((row) => row.id))
    );
    setMode("selected");
    clearSendFeedback();
  }

  function clearSelection() {
    if (sending) return;
    setSelectedIds(new Set());
    clearSendFeedback();
  }

  function emailIndividual(recipient: CampaignRecipientView) {
    if (
      sending ||
      !isEligibleForTemplate(templateKey, recipient.emailVerified)
    ) {
      return;
    }
    setSelectedIds(new Set([recipient.id]));
    setMode("selected");
    clearSendFeedback();
    document
      .getElementById("campaign-composer")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function insertToken(token: string) {
    const textarea = bodyRef.current;
    const start = textarea?.selectionStart ?? current.body.length;
    const end = textarea?.selectionEnd ?? current.body.length;
    updateDraft({
      body: `${current.body.slice(0, start)}${token}${current.body.slice(end)}`,
    });
    if (textarea) {
      requestAnimationFrame(() => {
        textarea.focus();
        const cursor = start + token.length;
        textarea.setSelectionRange(cursor, cursor);
      });
    }
  }

  function restoreDefaults() {
    if (saving || sending) return;
    setDrafts((prev) => ({
      ...prev,
      [templateKey]: pickDraft(DEFAULT_TEMPLATES[templateKey]),
    }));
    setSaveMessage({
      tone: "info",
      text: "Default copy loaded. Save the template to keep it.",
    });
    clearSendFeedback();
  }

  async function saveTemplate() {
    if (saving || sending) return;
    if (saveIssues.length > 0) {
      setSaveMessage({ tone: "err", text: saveIssues[0].message });
      return;
    }

    const normalized = normalizeCopy(current);
    setSaving(true);
    setSaveMessage(null);
    try {
      const response = await fetch("/api/admin/campaigns/templates", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: templateKey, ...normalized }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) {
        setSaveMessage({
          tone: "err",
          text: data.error ?? "Could not save the template.",
        });
        return;
      }
      setDrafts((prev) => ({ ...prev, [templateKey]: normalized }));
      setSavedDrafts((prev) => ({ ...prev, [templateKey]: normalized }));
      setSaveMessage({ tone: "ok", text: "Template saved." });
      router.refresh();
    } catch {
      setSaveMessage({
        tone: "err",
        text: "Network error. The template was not saved.",
      });
    } finally {
      setSaving(false);
    }
  }

  async function confirmSend() {
    if (sendingRef.current || sending || sendBlocker) return;
    sendingRef.current = true;
    setSending(true);
    setConfirming(false);
    setSendError(null);
    setSendResult(null);

    const copy = normalizeCopy(current);
    try {
      const response = await fetch("/api/admin/campaigns/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode,
          userIds:
            mode === "selected"
              ? eligibleSelected.map((recipient) => recipient.id)
              : undefined,
          filters: mode === "audience" ? filters : undefined,
          templateKey,
          ...copy,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as Partial<
        CampaignSendResult
      > & { error?: string };

      if (!response.ok) {
        setSendError(data.error ?? "Could not send the emails.");
        return;
      }

      const result: CampaignSendResult = {
        ok: Boolean(data.ok),
        campaignId: data.campaignId ?? "",
        total: data.total ?? 0,
        sent: data.sent ?? 0,
        failed: data.failed ?? 0,
        errors: Array.isArray(data.errors) ? data.errors : [],
      };
      setSendResult(result);
      setSelectedIds(new Set());
      router.refresh();
    } catch {
      setSendError(
        "Network error. Check Recent sends below before trying again."
      );
      router.refresh();
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  const currentBodyCount = current.body.length;

  return (
    <>
      <Card id="campaign-composer" className="scroll-mt-20 p-4 sm:p-5">
        <SectionHeader
          title="Send an email"
          description="Pick a template, personalise the copy and send to up to 85 people at a time."
          action={
            dirty ? <Badge tone="warn">Unsaved template edits</Badge> : undefined
          }
        />

        {!emailConfigured && (
          <div className="mt-4 flex items-start gap-2 rounded-[0.35rem] border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-800">
            <AlertCircle size={15} className="mt-0.5 shrink-0" />
            <span>
              Email sending isn&apos;t configured yet. Add{" "}
              <code className="font-mono text-[11px]">RESEND_API_KEY</code> to the
              environment to enable sending. You can still edit templates and
              preview them.
            </span>
          </div>
        )}

        <div className="mt-4 grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,430px)]">
          <div className="min-w-0">
            <p className={labelClass}>Template</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {TEMPLATE_KEYS.map((key) => {
                const item = TEMPLATE_META[key];
                const Icon = TEMPLATE_ICONS[key];
                const active = key === templateKey;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => chooseTemplate(key)}
                    disabled={saving || sending}
                    aria-pressed={active}
                    className={`rounded-[0.35rem] border p-3 text-left transition disabled:cursor-not-allowed disabled:opacity-60 ${
                      active
                        ? "border-[#2A5CE6] bg-[#2A5CE6]/[0.04] ring-1 ring-[#2A5CE6]/25"
                        : "border-neutral-200 bg-white hover:border-neutral-400"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-[0.3rem] ${
                          active
                            ? "bg-[#2A5CE6] text-white"
                            : "bg-neutral-100 text-neutral-600"
                        }`}
                      >
                        <Icon size={14} />
                      </span>
                      <span className="text-xs font-semibold text-neutral-900">
                        {item.name}
                      </span>
                      {active && (
                        <Check
                          size={13}
                          className="ml-auto shrink-0 text-[#2A5CE6]"
                        />
                      )}
                    </span>
                    <span className="mt-1.5 block text-[11px] leading-relaxed text-neutral-500">
                      {item.description}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="mt-4">
              <label htmlFor="campaign-subject" className={labelClass}>
                Subject
              </label>
              <input
                id="campaign-subject"
                value={current.subject}
                onChange={(event) =>
                  updateDraft({ subject: event.target.value })
                }
                disabled={sending}
                placeholder="Subject line"
                className={inputClass}
              />
            </div>

            <div className="mt-3">
              <div className="flex items-end justify-between gap-2">
                <label htmlFor="campaign-body" className={labelClass}>
                  Message
                </label>
                <span className="mb-1 text-[10px] text-neutral-400">
                  {currentBodyCount.toLocaleString()} / 6,000
                </span>
              </div>
              <textarea
                id="campaign-body"
                ref={bodyRef}
                value={current.body}
                onChange={(event) => updateDraft({ body: event.target.value })}
                disabled={sending}
                rows={12}
                placeholder="Write a short, friendly message…"
                className={`${inputClass} resize-y leading-relaxed`}
              />
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-neutral-500">Insert:</span>
                {PERSONALIZATION_TOKENS.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => insertToken(item.token)}
                    disabled={sending}
                    title={item.hint}
                    className="rounded-[0.25rem] border border-neutral-200 bg-neutral-50 px-1.5 py-0.5 font-mono text-[10px] text-neutral-600 transition hover:border-[#2A5CE6] hover:text-[#2A5CE6] disabled:opacity-40"
                  >
                    {item.token}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-neutral-500">
                Separate paragraphs with a blank line. Placeholders fill in per
                recipient. Bracketed text like{" "}
                <span className="font-mono">[this]</span> is a prompt and has to
                be replaced before sending. The button sits just above your
                sign-off.
              </p>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="campaign-cta-label" className={labelClass}>
                  Button label <span className="normal-case">(optional)</span>
                </label>
                <input
                  id="campaign-cta-label"
                  value={current.ctaLabel}
                  onChange={(event) =>
                    updateDraft({ ctaLabel: event.target.value })
                  }
                  disabled={sending}
                  placeholder="e.g. See what's new"
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="campaign-cta-url" className={labelClass}>
                  Button link <span className="normal-case">(optional)</span>
                </label>
                <input
                  id="campaign-cta-url"
                  value={current.ctaUrl}
                  onChange={(event) =>
                    updateDraft({ ctaUrl: event.target.value })
                  }
                  disabled={sending}
                  placeholder="{{appUrl}}/dashboard"
                  className={inputClass}
                />
              </div>
            </div>
            <p className="mt-1.5 text-[11px] text-neutral-500">
              Leave both empty for a simple note without a button.
            </p>

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={saveTemplate}
                disabled={saving || sending || !dirty}
                className="inline-flex items-center gap-1.5 rounded-[0.35rem] bg-black px-3 py-2 text-xs font-semibold text-white transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {saving ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Save size={14} />
                )}
                {saving ? "Saving…" : "Save template"}
              </button>
              <button
                type="button"
                onClick={restoreDefaults}
                disabled={saving || sending}
                className={subtleButtonClass}
              >
                <RotateCcw size={13} /> Restore default copy
              </button>
              <span className="text-[11px] text-neutral-500">
                {dirty
                  ? "Sending uses the copy above. Save it to reuse it next time."
                  : "Saved copy is up to date."}
              </span>
            </div>
            {saveMessage && (
              <p
                role="status"
                className={`mt-2 text-[11px] leading-relaxed ${
                  saveMessage.tone === "ok"
                    ? "text-emerald-700"
                    : saveMessage.tone === "err"
                      ? "text-red-600"
                      : "text-neutral-500"
                }`}
              >
                {saveMessage.text}
              </p>
            )}

            <div className="mt-5 border-t border-neutral-200 pt-4">
              <p className={labelClass}>Send to</p>
              <div className="grid grid-cols-2 gap-1 rounded-[0.35rem] border border-neutral-200 bg-neutral-50 p-1">
                <button
                  type="button"
                  aria-pressed={mode === "audience"}
                  onClick={() => changeMode("audience")}
                  disabled={sending}
                  className={`flex items-center justify-center gap-1.5 rounded-[0.3rem] px-2.5 py-1.5 text-xs font-semibold transition disabled:opacity-60 ${
                    mode === "audience"
                      ? "bg-white text-neutral-900 shadow-sm ring-1 ring-neutral-200"
                      : "text-neutral-500 hover:text-neutral-800"
                  }`}
                >
                  Filtered audience
                  <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] font-semibold text-neutral-600">
                    {eligibleAudienceCount.toLocaleString()}
                  </span>
                </button>
                <button
                  type="button"
                  aria-pressed={mode === "selected"}
                  onClick={() => changeMode("selected")}
                  disabled={sending}
                  className={`flex items-center justify-center gap-1.5 rounded-[0.3rem] px-2.5 py-1.5 text-xs font-semibold transition disabled:opacity-60 ${
                    mode === "selected"
                      ? "bg-white text-neutral-900 shadow-sm ring-1 ring-neutral-200"
                      : "text-neutral-500 hover:text-neutral-800"
                  }`}
                >
                  Selected recipients
                  <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] font-semibold text-neutral-600">
                    {eligibleSelected.length.toLocaleString()}
                  </span>
                </button>
              </div>

              {mode === "audience" ? (
                <>
                  {eligibleAudienceCount > MAX_EMAIL_RECIPIENTS ? (
                    <p className="mt-2 text-[11px] leading-relaxed text-red-600">
                      {eligibleAudienceCount.toLocaleString()} eligible
                      recipients match these filters. That&apos;s over the{" "}
                      {MAX_EMAIL_RECIPIENTS}-email limit, so narrow the filters
                      or tick specific people in the table below.
                    </p>
                  ) : (
                    <p className="mt-2 text-[11px] leading-relaxed text-neutral-500">
                      Sends to{" "}
                      <strong className="font-semibold text-neutral-700">
                        {eligibleAudienceCount.toLocaleString()}
                      </strong>{" "}
                      eligible{" "}
                      {eligibleAudienceCount === 1 ? "person" : "people"} in the
                      current filtered audience (
                      {summary.total.toLocaleString()} matched in total).
                    </p>
                  )}
                  {filterLabels.length > 0 && (
                    <div className="mt-2 flex flex-wrap items-center gap-1">
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
                        Filters
                      </span>
                      {filterLabels.map((label) => (
                        <span
                          key={label}
                          className="max-w-full truncate rounded-[0.3rem] border border-neutral-200 bg-neutral-50 px-1.5 py-0.5 text-[10px] font-medium text-neutral-600"
                        >
                          {label}
                        </span>
                      ))}
                      <a
                        href="#audience-filters"
                        className="text-[10px] font-semibold text-[#2A5CE6] hover:underline"
                      >
                        Edit
                      </a>
                    </div>
                  )}
                </>
              ) : eligibleSelected.length === 0 ? (
                <p className="mt-2 text-[11px] leading-relaxed text-neutral-500">
                  No one selected yet. Tick people in the table below, or click{" "}
                  <span className="font-medium text-neutral-700">Email</span>{" "}
                  on a row to write to one person.
                </p>
              ) : (
                <p className="mt-2 text-[11px] leading-relaxed text-neutral-500">
                  Sends to{" "}
                  <strong className="font-semibold text-neutral-700">
                    {eligibleSelected.length.toLocaleString()}
                  </strong>{" "}
                  selected{" "}
                  {eligibleSelected.length === 1 ? "recipient" : "recipients"}.
                </p>
              )}

              <p className="mt-1 text-[11px] leading-relaxed text-neutral-500">
                {meta.hint} Maximum {MAX_EMAIL_RECIPIENTS} emails per send.
              </p>

              {sendError && (
                <div
                  role="alert"
                  className="mt-3 flex items-start gap-2 rounded-[0.35rem] border border-red-200 bg-red-50 px-3 py-2.5 text-[11px] leading-relaxed text-red-700"
                >
                  <AlertCircle size={14} className="mt-0.5 shrink-0" />
                  <span>{sendError}</span>
                </div>
              )}

              {sendResult && (
                <div
                  role="status"
                  className={`mt-3 rounded-[0.35rem] border px-3 py-2.5 text-[11px] leading-relaxed ${
                    sendResult.failed === 0
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : sendResult.sent === 0
                        ? "border-red-200 bg-red-50 text-red-800"
                        : "border-amber-200 bg-amber-50 text-amber-800"
                  }`}
                >
                  <p className="flex items-start gap-1.5 font-semibold">
                    {sendResult.failed === 0 ? (
                      <CheckCircle2 size={14} className="mt-0.5 shrink-0" />
                    ) : (
                      <AlertCircle size={14} className="mt-0.5 shrink-0" />
                    )}
                    <span>
                      {sendResult.failed === 0
                        ? `Sent to ${sendResult.sent} ${
                            sendResult.sent === 1 ? "person" : "people"
                          }.`
                        : `Sent ${sendResult.sent} of ${sendResult.total}. ${sendResult.failed} failed.`}
                    </span>
                  </p>
                  {sendResult.failed > 0 && (
                    <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
                      {sendResult.errors.slice(0, 3).map((item, index) => (
                        <li key={`${item.email}-${index}`}>
                          <span className="font-medium">{item.email}</span> —{" "}
                          {item.error}
                        </li>
                      ))}
                      {sendResult.errors.length > 3 && (
                        <li>
                          …and {sendResult.errors.length - 3} more. Full details
                          are in Recent sends below.
                        </li>
                      )}
                    </ul>
                  )}
                  {sendResult.failed === 0 && (
                    <p className="mt-1">
                      Delivery and time sent are tracked in Recent sends below.
                    </p>
                  )}
                </div>
              )}

              {confirming && !sendBlocker ? (
                <div className="mt-3 rounded-[0.35rem] border border-neutral-300 bg-neutral-50 p-3">
                  <p className="text-xs font-semibold text-neutral-900">
                    Send “{normalizeCopy(current).subject || "Untitled"}” to{" "}
                    {sendCount.toLocaleString()}{" "}
                    {sendCount === 1 ? "person" : "people"}?
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-neutral-500">
                    Emails go out immediately through Resend and can&apos;t be
                    unsent.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={confirmSend}
                      disabled={sending}
                      className="inline-flex items-center gap-1.5 rounded-[0.35rem] bg-[#2A5CE6] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#1f49c4] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {sending ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <Send size={13} />
                      )}
                      {sending
                        ? "Sending…"
                        : `Yes, send ${sendCount.toLocaleString()}`}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirming(false)}
                      disabled={sending}
                      className={subtleButtonClass}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirming(true)}
                  disabled={Boolean(sendBlocker) || sending}
                  className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-[0.35rem] bg-black px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {sending ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <Send size={15} />
                  )}
                  {sending ? "Sending…" : "Review & send"}
                </button>
              )}

              {sendBlocker && !confirming && (
                <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-relaxed text-amber-700">
                  <AlertCircle size={13} className="mt-0.5 shrink-0" />
                  <span>{sendBlocker}</span>
                </p>
              )}
            </div>
          </div>

          <div className="min-w-0">
            <div className="overflow-hidden rounded-[0.35rem] border border-neutral-200 bg-white">
              <div className="flex items-center justify-between gap-2 border-b border-neutral-200 bg-neutral-50 px-3 py-2">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                  Live preview
                </span>
                <span className="truncate text-[11px] text-neutral-500">
                  as {sampleName}
                </span>
              </div>
              <iframe
                title="Email preview"
                srcDoc={previewHtml}
                sandbox=""
                className="h-[620px] w-full bg-[#f4f4f5]"
              />
            </div>
            <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-relaxed text-neutral-500">
              <Info size={13} className="mt-0.5 shrink-0" />
              <span>
                This is how the email will look in an inbox, with the first
                matching recipient&apos;s details filled in.
              </span>
            </p>
          </div>
        </div>
      </Card>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 p-4">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-neutral-900">
              <Users size={16} /> Recipients
            </div>
            <p className="mt-0.5 text-[11px] leading-relaxed text-neutral-500">
              Tick people to email them directly, or use the filtered audience
              in the composer. {meta.hint}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-neutral-500">
              {selectedRecipients.length.toLocaleString()} selected
            </span>
            <button
              type="button"
              onClick={selectFirstEligible}
              disabled={visibleEligible.length === 0 || sending}
              className={subtleButtonClass}
            >
              {visibleEligible.length === 0
                ? "No eligible shown"
                : `Select ${Math.min(
                    MAX_EMAIL_RECIPIENTS,
                    visibleEligible.length
                  )} eligible`}
            </button>
            {selectedRecipients.length > 0 && (
              <button
                type="button"
                onClick={clearSelection}
                disabled={sending}
                className={subtleButtonClass}
              >
                Clear
              </button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] text-left text-xs">
            <thead className="border-b border-neutral-200 bg-neutral-50 text-[10px] uppercase tracking-wide text-neutral-500">
              <tr>
                <th className="w-8 px-4 py-2.5">
                  <span className="sr-only">Select</span>
                </th>
                <th className="px-4 py-2.5 font-semibold">Name</th>
                <th className="px-4 py-2.5 font-semibold">Email</th>
                <th className="px-4 py-2.5 font-semibold">Organization</th>
                <th className="px-4 py-2.5 font-semibold">Country</th>
                <th className="px-4 py-2.5 font-semibold">Account</th>
                <th className="px-4 py-2.5 font-semibold">Verified</th>
                <th className="px-4 py-2.5 font-semibold">Joined</th>
                <th className="px-4 py-2.5 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {recipients.map((recipient) => {
                const eligible = isEligibleForTemplate(
                  templateKey,
                  recipient.emailVerified
                );
                const checked = selectedIds.has(recipient.id);
                const capReached =
                  selectedRecipients.length >= MAX_EMAIL_RECIPIENTS;
                const disabled =
                  !eligible || sending || (!checked && capReached);
                const checkboxTitle = !eligible
                  ? ineligibleHint
                  : !checked && capReached
                    ? `Limit is ${MAX_EMAIL_RECIPIENTS} recipients per send.`
                    : undefined;
                return (
                  <tr
                    key={recipient.id}
                    className="transition hover:bg-neutral-50"
                  >
                    <td className="px-4 py-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={disabled}
                        onChange={() => toggleRecipient(recipient)}
                        aria-label={`Select ${recipient.email}`}
                        title={checkboxTitle}
                        className="h-3.5 w-3.5 rounded-[0.2rem] border-neutral-300 accent-[#2A5CE6] disabled:cursor-not-allowed disabled:opacity-30"
                      />
                    </td>
                    <td className="px-4 py-2.5 font-medium text-neutral-900">
                      {recipient.name ?? "Unnamed"}
                    </td>
                    <td className="px-4 py-2.5 text-neutral-700">
                      {recipient.email}
                    </td>
                    <td className="px-4 py-2.5 text-neutral-600">
                      {recipient.orgName}
                    </td>
                    <td className="px-4 py-2.5 text-neutral-600">
                      {recipient.country ?? "—"}
                    </td>
                    <td className="px-4 py-2.5 text-neutral-600">
                      {recipient.accountType ?? "—"}
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge
                        tone={recipient.emailVerified ? "success" : "neutral"}
                      >
                        {recipient.emailVerified ? "yes" : "no"}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 text-neutral-500">
                      {formatDate(recipient.createdAt)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => emailIndividual(recipient)}
                        disabled={!eligible || sending}
                        title={
                          eligible
                            ? `Email ${recipient.name ?? recipient.email}`
                            : ineligibleHint
                        }
                        className="inline-flex items-center gap-1 rounded-[0.3rem] border border-neutral-300 bg-white px-2 py-1 text-[11px] font-semibold text-neutral-700 transition hover:border-neutral-500 disabled:cursor-not-allowed disabled:opacity-35"
                      >
                        <Mail size={12} /> Email
                      </button>
                    </td>
                  </tr>
                );
              })}
              {recipients.length === 0 && (
                <tr>
                  <td
                    colSpan={9}
                    className="px-4 py-10 text-center text-neutral-500"
                  >
                    <EmptyState message="No recipients match the current filters." />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {totalRecipients > recipients.length && (
          <div className="border-t border-neutral-100 px-4 py-2 text-[11px] text-neutral-500">
            Showing the first {recipients.length.toLocaleString()} of{" "}
            {totalRecipients.toLocaleString()} matching recipients.
            Filtered-audience sends still include everyone who matches.
          </div>
        )}
      </Card>
    </>
  );
}
