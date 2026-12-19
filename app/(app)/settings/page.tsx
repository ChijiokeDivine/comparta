// app/(app)/settings/page.tsx
"use client";

import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { KybPill } from "../_components/Kyb";
import { formatDate } from "@/app/invoices/_components/format";
import {
  ButtonSpinner,
  FormMessage,
  SettingsPageHeader,
  SettingsSection,
  SettingsStack,
  Skeleton,
  btn3dPrimaryStyle,
  primaryButtonClass,
  secondaryButtonClass,
  settingsInputClass,
} from "./_components/SettingsUI";

interface OrgProfile {
  id: string;
  legalName: string;
  username: string | null;
  kybStatus: "PENDING" | "APPROVED" | "REJECTED";
  kybApprovedAt: string | null;
  createdAt: string;
}

interface OrgResponse {
  organization?: OrgProfile;
  error?: string;
}

function OrganizationSettingsSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading organization settings"
    >
      <div className="mb-12 sm:mb-14">
        <Skeleton className="h-6 w-36" />
      </div>
      <div className="space-y-12 sm:space-y-16">
        {[0, 1, 2].map((i) => (
          <div key={i}>
            <Skeleton className="h-4 w-28" />
            <Skeleton className="mt-5 h-5 w-32" />
            {i > 0 ? (
              <>
                <Skeleton className="mt-5 h-10 w-full max-w-sm" />
                <Skeleton className="mt-5 h-9 w-28" />
              </>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function OrganizationSettingsPage() {
  const { data: session } = useSession();
  const canEdit =
    session?.user?.role === "OWNER" || session?.user?.role === "ADMIN";

  const [org, setOrg] = useState<OrgProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [legalName, setLegalName] = useState("");
  const [savingName, setSavingName] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [nameSaved, setNameSaved] = useState(false);

  const [usernameInput, setUsernameInput] = useState("");
  const [claiming, setClaiming] = useState(false);
  const [usernameError, setUsernameError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    fetch("/api/org")
      .then(async (res) => ({
        ok: res.ok,
        data: (await res.json().catch(() => null)) as OrgResponse | null,
      }))
      .then(({ ok, data }) => {
        if (cancelled) return;
        if (!ok || !data?.organization) {
          setLoadError(data?.error ?? "Failed to load organization");
          return;
        }
        setOrg(data.organization);
        setLegalName(data.organization.legalName ?? "");
        setLoadError(null);
      })
      .catch(() => {
        if (!cancelled) setLoadError("Failed to load organization");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  function retryLoad() {
    setLoading(true);
    setLoadError(null);
    fetch("/api/org")
      .then(async (res) => ({
        ok: res.ok,
        data: (await res.json().catch(() => null)) as OrgResponse | null,
      }))
      .then(({ ok, data }) => {
        if (!ok || !data?.organization) {
          setLoadError(data?.error ?? "Failed to load organization");
          return;
        }
        setOrg(data.organization);
        setLegalName(data.organization.legalName ?? "");
        setLoadError(null);
      })
      .catch(() => setLoadError("Failed to load organization"))
      .finally(() => setLoading(false));
  }

  async function handleSaveName(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmed = legalName.trim();
    if (trimmed.length < 2) {
      setNameError("Legal business name must be at least 2 characters.");
      return;
    }

    setNameError(null);
    setNameSaved(false);
    setSavingName(true);
    try {
      const res = await fetch("/api/org", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ legalName: trimmed }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setNameError(data?.error ?? "Could not save changes");
        return;
      }
      const nextLegalName = data?.organization?.legalName ?? trimmed;
      setOrg((prev) => (prev ? { ...prev, legalName: nextLegalName } : prev));
      setLegalName(nextLegalName);
      setNameSaved(true);
    } catch {
      setNameError("Could not save changes");
    } finally {
      setSavingName(false);
    }
  }

  async function handleClaimUsername(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const candidate = usernameInput.trim();
    if (!candidate || !org) return;

    setUsernameError(null);
    if (org.kybStatus !== "APPROVED") {
      setUsernameError(
        "Your organization must be verified before claiming a username."
      );
      return;
    }

    setClaiming(true);
    try {
      const res = await fetch("/api/username/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: candidate }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setUsernameError(data?.error ?? "Could not claim username");
        return;
      }
      const claimed = data?.organization?.username ?? candidate.toLowerCase();
      setOrg((prev) => (prev ? { ...prev, username: claimed } : prev));
      setUsernameInput("");
    } catch {
      setUsernameError("Could not claim username");
    } finally {
      setClaiming(false);
    }
  }

  if (loading) return <OrganizationSettingsSkeleton />;

  if (!org) {
    return (
      <div>
        <SettingsPageHeader title="Organization" />
        <p className="text-sm text-red-600">
          {loadError ?? "Failed to load organization."}
        </p>
        <button
          type="button"
          onClick={retryLoad}
          className="mt-4 text-sm font-medium text-[#0B1E3F] underline underline-offset-4 hover:text-[#3E4A6B]"
        >
          Try again
        </button>
      </div>
    );
  }

  const verificationDetail = org.kybApprovedAt
    ? `Approved ${formatDate(org.kybApprovedAt)}`
    : org.kybStatus === "PENDING"
      ? "Pending review."
      : "Contact support if you need help.";
  const canClaimUsername = org.kybStatus === "APPROVED";
  const trimmedName = legalName.trim();

  return (
    <div>
      <SettingsPageHeader title="Organization" />

      <SettingsStack>
        <SettingsSection title="Verification">
          <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-6">
            <p className="min-w-0 text-sm text-[#3E4A6B]">{verificationDetail}</p>
            <span className="shrink-0">
              <KybPill status={org.kybStatus} />
            </span>
          </div>
        </SettingsSection>

        <SettingsSection title="Legal business name">
          <form onSubmit={handleSaveName} className="max-w-sm space-y-5">
            <label htmlFor="legalName" className="sr-only">
              Legal business name
            </label>
            <input
              id="legalName"
              value={legalName}
              onChange={(e) => {
                setLegalName(e.target.value);
                setNameSaved(false);
                if (nameError) setNameError(null);
              }}
              disabled={!canEdit}
              minLength={2}
              maxLength={200}
              autoComplete="organization"
              className={settingsInputClass}
            />

            {!canEdit ? (
              <p className="text-xs text-[#7C8CA6]">
                Only owners and admins can edit this.
              </p>
            ) : null}

            {nameError ? <FormMessage tone="error">{nameError}</FormMessage> : null}

            {canEdit ? (
              <div className="flex flex-wrap items-center gap-4">
                <button
                  type="submit"
                  disabled={
                    savingName ||
                    trimmedName.length < 2 ||
                    trimmedName === org.legalName
                  }
                  className={primaryButtonClass}
                  style={btn3dPrimaryStyle}
                >
                  {savingName ? (
                    <>
                      <ButtonSpinner />
                      Saving…
                    </>
                  ) : (
                    "Save"
                  )}
                </button>
                {nameSaved ? (
                  <FormMessage tone="success">Saved.</FormMessage>
                ) : null}
              </div>
            ) : null}
          </form>
        </SettingsSection>

        <SettingsSection title="Comparta username">
          {org.username ? (
            <p className="font-mono text-sm font-medium text-[#0B1E3F]">
              @{org.username}
            </p>
          ) : (
            <form onSubmit={handleClaimUsername} className="max-w-sm space-y-5">
              <div className="relative">
                <label htmlFor="orgUsername" className="sr-only">
                  Comparta username
                </label>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-sm text-[#7C8CA6]"
                >
                  @
                </span>
                <input
                  id="orgUsername"
                  value={usernameInput}
                  onChange={(e) => {
                    setUsernameInput(e.target.value);
                    if (usernameError) setUsernameError(null);
                  }}
                  placeholder="yourbusiness"
                  disabled={!canClaimUsername || claiming}
                  minLength={3}
                  maxLength={20}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className={`${settingsInputClass} pl-8`}
                />
              </div>

              {!canClaimUsername ? (
                <p className="text-xs text-[#7C8CA6]">
                  Available after verification.
                </p>
              ) : null}

              {usernameError ? (
                <FormMessage tone="error">{usernameError}</FormMessage>
              ) : null}

              <button
                type="submit"
                disabled={
                  !canClaimUsername || claiming || !usernameInput.trim()
                }
                className={secondaryButtonClass}
              >
                {claiming ? (
                  <>
                    <ButtonSpinner />
                    Claiming…
                  </>
                ) : (
                  "Claim"
                )}
              </button>
            </form>
          )}
        </SettingsSection>
      </SettingsStack>
    </div>
  );
}
