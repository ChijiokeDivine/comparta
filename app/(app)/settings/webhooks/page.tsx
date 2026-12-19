// app/(app)/settings/webhooks/page.tsx
"use client";

import { useCallback, useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { formatDate } from "@/app/invoices/_components/format";
import {
  ButtonSpinner,
  FormMessage,
  SettingsPageHeader,
  SettingsSection,
  SettingsStack,
  Skeleton,
  StatusChip,
  btn3dPrimaryStyle,
  primaryButtonClass,
  secondaryButtonClass,
} from "../_components/SettingsUI";

interface WebhookEvent {
  id: string;
  source: string;
  eventType: string | null;
  signatureOk: boolean;
  status: "RECEIVED" | "PROCESSED" | "FAILED";
  processError: string | null;
  createdAt: string;
  processedAt: string | null;
}

interface PajWebhookDiagnostics {
  target: {
    url: string | null;
    source: "env" | "derived" | "none";
    public: boolean;
    reason: string | null;
  };
  autoRegister: boolean;
  secret: {
    source: "env" | "stored" | "missing";
    hint: string | null;
    matchesProvider: boolean | null;
    error: string | null;
  };
  registration: {
    url: string | null;
    registeredAt: string | null;
    matchesTarget: boolean;
  };
  events: {
    last24h: number;
    failed24h: number;
    lastDeliveryAt: string | null;
    lastDeliveryStatus: string | null;
  };
}

function secretLabel(diagnostics: PajWebhookDiagnostics): string {
  const { secret } = diagnostics;
  if (secret.source === "env") return "PAJ_CASH_WEBHOOK_SECRET";
  if (secret.source === "stored") return "Stored from Paj";
  return "Not configured";
}

function eventTone(
  status: WebhookEvent["status"]
): "success" | "danger" | "info" {
  if (status === "PROCESSED") return "success";
  if (status === "FAILED") return "danger";
  return "info";
}

function EventsSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading webhook events"
      className="divide-y divide-[#F2F4F8]"
    >
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="flex items-start justify-between gap-4 py-5"
        >
          <div className="min-w-0 flex-1">
            <Skeleton className="h-3.5 w-44" />
            <Skeleton className="mt-2 h-3 w-56 max-w-full" />
          </div>
          <Skeleton className="h-5 w-20 rounded-full" />
        </div>
      ))}
    </div>
  );
}

function WebhooksSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading webhook settings"
    >
      <div className="mb-12 sm:mb-14">
        <Skeleton className="h-6 w-32" />
      </div>
      <div className="space-y-12 sm:space-y-16">
        <div>
          <Skeleton className="h-4 w-32" />
          <div className="mt-6 grid gap-x-8 gap-y-8 sm:grid-cols-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
          <Skeleton className="mt-8 h-9 w-32" />
        </div>
        <div>
          <Skeleton className="h-4 w-36" />
          <Skeleton className="mt-6 h-24 w-full" />
        </div>
      </div>
    </div>
  );
}

export default function WebhookEventsPage() {
  const { data: session, status: sessionStatus } = useSession();
  const isOwner = session?.user?.role === "OWNER";

  const [events, setEvents] = useState<WebhookEvent[]>([]);
  const [eventsLoading, setEventsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reprocessingId, setReprocessingId] = useState<string | null>(null);
  const [resultById, setResultById] = useState<Record<string, string>>({});

  const [paj, setPaj] = useState<PajWebhookDiagnostics | null>(null);
  const [pajAction, setPajAction] = useState<"register" | "test" | null>(null);
  const [pajMessage, setPajMessage] = useState<string | null>(null);
  const [pajError, setPajError] = useState<string | null>(null);

  const refetch = useCallback(() => {
    setEventsLoading(true);
    fetch("/api/org/webhook-events")
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        return { ok: res.ok, data };
      })
      .then(({ ok, data }) => {
        if (!ok) {
          setError(data?.error ?? "Failed to load webhook events");
          return;
        }
        setEvents(data?.events ?? []);
      })
      .catch(() => setError("Failed to load webhook events"))
      .finally(() => setEventsLoading(false));
  }, []);

  useEffect(() => {
    if (!isOwner) return;

    let cancelled = false;

    async function load() {
      try {
        const [eventsRes, pajRes] = await Promise.all([
          fetch("/api/org/webhook-events").then(async (res) => {
            const data = await res.json().catch(() => null);
            return { ok: res.ok, data };
          }),
          fetch("/api/paj/webhook").then(async (res) => ({
            ok: res.ok,
            body: await res.json().catch(() => null),
          })),
        ]);

        if (cancelled) return;

        if (eventsRes.ok) {
          setEvents(eventsRes.data?.events ?? []);
        }
        if (pajRes.ok && pajRes.body) {
          setPaj(pajRes.body as PajWebhookDiagnostics);
        }

        const errors: string[] = [];
        if (!eventsRes.ok) {
          errors.push(eventsRes.data?.error ?? "Failed to load webhook events");
        }
        if (!(pajRes.ok && pajRes.body)) {
          errors.push(
            "Paj webhook status is unavailable. If this deployment is new, run the latest database migration."
          );
        }
        setError(errors.length ? errors.join(" ") : null);
      } catch {
        if (!cancelled) setError("Failed to load webhook events");
      } finally {
        if (!cancelled) setEventsLoading(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [isOwner]);

  async function handleReprocess(id: string) {
    setReprocessingId(id);
    setResultById((prev) => ({ ...prev, [id]: "" }));
    try {
      const res = await fetch(`/api/org/webhook-events/${id}/reprocess`, {
        method: "POST",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setResultById((prev) => ({
          ...prev,
          [id]: data?.error ?? "Reprocessing failed",
        }));
        return;
      }
      setResultById((prev) => ({
        ...prev,
        [id]: data?.result?.changed
          ? "Reprocessed. The order moved to its latest status."
          : "Reprocessed. Nothing new to apply.",
      }));
      refetch();
    } catch {
      setResultById((prev) => ({ ...prev, [id]: "Reprocessing failed" }));
    } finally {
      setReprocessingId(null);
    }
  }

  async function runPajAction(action: "register" | "test") {
    setPajAction(action);
    setPajMessage(null);
    setPajError(null);
    try {
      const res = await fetch("/api/paj/webhook", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setPajError(data?.error ?? "That didn't work. Try again.");
        return;
      }
      if (data?.diagnostics) {
        setPaj(data.diagnostics as PajWebhookDiagnostics);
      }

      if (action === "register") {
        const hint = data?.registration?.secretHint;
        if (data?.registration?.secretSource === "missing") {
          setPajError(
            "URL connected, but Paj returned no signing secret. Deliveries would be stored as unverified — reconnect, or set PAJ_CASH_WEBHOOK_SECRET."
          );
        } else {
          setPajMessage(
            hint
              ? `Payout updates are now signed and verified (secret …${hint}).`
              : "Webhook URL registered with Paj."
          );
        }
      } else {
        const result = data?.result as
          | { delivered: boolean; durationMs: number; error?: string }
          | undefined;
        if (result?.delivered) {
          setPajMessage(
            `Test delivery accepted by this endpoint in ${result.durationMs}ms.`
          );
        } else {
          setPajError(
            `Paj couldn't deliver the test: ${
              result?.error ?? "unknown error"
            }. Check the URL is public https and does not redirect.`
          );
        }
      }
      refetch();
    } catch {
      setPajError("That didn't work. Try again.");
    } finally {
      setPajAction(null);
    }
  }

  if (sessionStatus === "loading" || (isOwner && eventsLoading && !paj)) {
    return <WebhooksSkeleton />;
  }

  if (!isOwner) {
    return (
      <div>
        <SettingsPageHeader title="Webhooks" />
        <p className="text-sm text-[#7C8CA6]">Owner access only.</p>
      </div>
    );
  }

  return (
    <div>
      <SettingsPageHeader title="Webhooks" />

      {error ? (
        <p className="mb-10 max-w-md text-sm leading-relaxed text-red-600">
          {error}
        </p>
      ) : null}

      <SettingsStack>
        {paj ? (
          <SettingsSection
            title="Paj bank transfers"
            action={
              <>
                {paj.registration.matchesTarget ? (
                  <StatusChip tone="success">Connected</StatusChip>
                ) : (
                  <StatusChip tone="warning">Not connected</StatusChip>
                )}
                {paj.events.failed24h > 0 ? (
                  <StatusChip tone="danger">
                    {paj.events.failed24h} failed 24h
                  </StatusChip>
                ) : null}
              </>
            }
          >
            <dl className="grid gap-x-10 gap-y-8 sm:grid-cols-2">
              <div className="min-w-0">
                <dt className="text-xs text-[#7C8CA6]">Endpoint</dt>
                <dd className="mt-2 break-all font-mono text-[13px] text-[#0B1E3F]">
                  {paj.target.url ?? "Not configured"}
                </dd>
                {!paj.target.public && paj.target.reason ? (
                  <p className="mt-2 text-xs leading-relaxed text-amber-700">
                    {paj.target.reason}
                  </p>
                ) : null}
              </div>

              <div className="min-w-0">
                <dt className="text-xs text-[#7C8CA6]">Signing secret</dt>
                <dd className="mt-2 text-[13px] text-[#0B1E3F]">
                  {secretLabel(paj)}
                  {paj.secret.hint ? (
                    <span className="font-mono text-[#7C8CA6]">
                      {" "}
                      ····{paj.secret.hint}
                    </span>
                  ) : null}
                </dd>
                {paj.secret.matchesProvider === false ? (
                  <p className="mt-2 text-xs leading-relaxed text-amber-700">
                    This doesn&apos;t match the secret Paj has for this key.
                    Clear PAJ_CASH_WEBHOOK_SECRET and reconnect.
                  </p>
                ) : null}
                {paj.secret.error && paj.secret.source === "missing" ? (
                  <p className="mt-2 text-xs leading-relaxed text-[#7C8CA6]">
                    {paj.secret.error}
                  </p>
                ) : null}
              </div>

              <div>
                <dt className="text-xs text-[#7C8CA6]">Last delivery</dt>
                <dd className="mt-2 text-[13px] text-[#0B1E3F]">
                  {paj.events.lastDeliveryAt
                    ? `${formatDate(paj.events.lastDeliveryAt)}${
                        paj.events.lastDeliveryStatus
                          ? ` · ${paj.events.lastDeliveryStatus}`
                          : ""
                      }`
                    : "None yet"}
                </dd>
              </div>

              <div>
                <dt className="text-xs text-[#7C8CA6]">Last 24 hours</dt>
                <dd className="mt-2 text-[13px] text-[#0B1E3F]">
                  {paj.events.last24h} received
                  {paj.events.failed24h > 0
                    ? ` · ${paj.events.failed24h} failed`
                    : ""}
                </dd>
              </div>
            </dl>

            {paj.registration.url && !paj.registration.matchesTarget ? (
              <p className="mt-6 text-xs leading-relaxed text-amber-700">
                Paj is pointed at{" "}
                <span className="font-mono">{paj.registration.url}</span>.{" "}
                Reconnect to move it.
              </p>
            ) : null}

            <div className="mt-8 space-y-4">
              <div className="flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={() => runPajAction("register")}
                  disabled={pajAction !== null || !paj.target.public}
                  className={primaryButtonClass}
                  style={btn3dPrimaryStyle}
                >
                  {pajAction === "register" ? (
                    <>
                      <ButtonSpinner />
                      Connecting…
                    </>
                  ) : paj.registration.matchesTarget ? (
                    "Reconnect"
                  ) : (
                    "Connect webhook"
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => runPajAction("test")}
                  disabled={pajAction !== null || !paj.registration.url}
                  className={secondaryButtonClass}
                >
                  {pajAction === "test" ? (
                    <>
                      <ButtonSpinner />
                      Sending…
                    </>
                  ) : (
                    "Send test"
                  )}
                </button>
              </div>

              {pajMessage || pajError ? (
                <div className="space-y-2">
                  {pajMessage ? (
                    <FormMessage tone="success">{pajMessage}</FormMessage>
                  ) : null}
                  {pajError ? (
                    <FormMessage tone="error">{pajError}</FormMessage>
                  ) : null}
                </div>
              ) : null}
            </div>
          </SettingsSection>
        ) : null}

        <SettingsSection title="Recent deliveries">
          {eventsLoading ? (
            <EventsSkeleton />
          ) : events.length === 0 ? (
            <p className="text-sm text-[#7C8CA6]">No events yet.</p>
          ) : (
            <div className="divide-y divide-[#F2F4F8]">
              {events.map((ev) => {
                const result = resultById[ev.id];
                const showReprocess =
                  ev.eventType === "transactions.inbound" || ev.source === "paj";

                return (
                  <div key={ev.id} className="py-5">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <p className="text-[13px] font-medium text-[#0B1E3F]">
                            {ev.eventType ?? "Unknown event"}
                          </p>
                          <span className="font-mono text-[11px] text-[#7C8CA6]">
                            {ev.source}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-[#7C8CA6]">
                          {formatDate(ev.createdAt)}
                          {ev.processedAt ? (
                            <> · Processed {formatDate(ev.processedAt)}</>
                          ) : null}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                        {!ev.signatureOk ? (
                          <StatusChip tone="danger">Signature failed</StatusChip>
                        ) : null}
                        <StatusChip tone={eventTone(ev.status)}>
                          {ev.status}
                        </StatusChip>
                      </div>
                    </div>

                    {ev.processError ? (
                      <p className="mt-3 text-xs leading-relaxed text-red-600">
                        {ev.processError}
                      </p>
                    ) : null}

                    {showReprocess ? (
                      <div className="mt-4 flex flex-wrap items-center gap-4">
                        <button
                          type="button"
                          onClick={() => handleReprocess(ev.id)}
                          disabled={reprocessingId === ev.id}
                          className={secondaryButtonClass}
                        >
                          {reprocessingId === ev.id ? (
                            <>
                              <ButtonSpinner />
                              Reprocessing…
                            </>
                          ) : (
                            "Reprocess"
                          )}
                        </button>
                        {result ? (
                          <p
                            className={`text-xs leading-relaxed ${
                              result.toLowerCase().includes("failed")
                                ? "text-red-600"
                                : "text-[#7C8CA6]"
                            }`}
                          >
                            {result}
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </SettingsSection>
      </SettingsStack>
    </div>
  );
}
