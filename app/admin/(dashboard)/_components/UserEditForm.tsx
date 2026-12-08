"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export type EditableUser = {
  id: string;
  name: string | null;
  email: string;
  role: string;
  emailVerified: boolean;
  onboardingCompleted: boolean;
};

export type EditableOrg = {
  legalName: string;
  country: string | null;
  accountType: string | null;
  kybStatus: string;
  preferredCurrencyCode?: string | null;
};

const inputClass =
  "w-full rounded-[0.35rem] border border-neutral-300 bg-white px-2.5 py-2 text-sm text-neutral-900 outline-none transition focus:border-[#2A5CE6] focus:ring-2 focus:ring-[#2A5CE6]/15";
const labelClass = "mb-1 block text-[11px] font-semibold uppercase tracking-wide text-neutral-500";

export default function UserEditForm({
  user,
  org,
  onSaved,
}: {
  user: EditableUser;
  org: EditableOrg;
  onSaved?: () => void;
}) {
  const router = useRouter();
  const [name, setName] = useState(user.name ?? "");
  const [email, setEmail] = useState(user.email);
  const [role, setRole] = useState(user.role);
  const [emailVerified, setEmailVerified] = useState(user.emailVerified);
  const [onboardingCompleted, setOnboardingCompleted] = useState(user.onboardingCompleted);
  const [legalName, setLegalName] = useState(org.legalName);
  const [country, setCountry] = useState(org.country ?? "");
  const [accountType, setAccountType] = useState(org.accountType ?? "");
  const [kybStatus, setKybStatus] = useState(org.kybStatus);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      const response = await fetch(`/api/admin/users/${user.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim() ? name.trim() : null,
          email: email.trim(),
          role,
          emailVerified,
          onboardingCompleted,
          org: {
            legalName: legalName.trim(),
            country: country.trim() ? country.trim().toUpperCase() : null,
            accountType: accountType || null,
            kybStatus,
          },
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setMessage({ tone: "err", text: data.error ?? "Update failed." });
        return;
      }
      setMessage({ tone: "ok", text: "Saved." });
      router.refresh();
      onSaved?.();
    } catch {
      setMessage({ tone: "err", text: "Network error. Try again." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className={labelClass}>Full name</label>
          <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className={labelClass}>Email</label>
          <input
            className={inputClass}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </div>
        <div>
          <label className={labelClass}>Role</label>
          <select className={inputClass} value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="OWNER">Owner</option>
            <option value="ADMIN">Admin</option>
            <option value="MEMBER">Member</option>
          </select>
        </div>
        <div>
          <label className={labelClass}>KYB status</label>
          <select
            className={inputClass}
            value={kybStatus}
            onChange={(e) => setKybStatus(e.target.value)}
          >
            <option value="PENDING">Pending</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
          </select>
        </div>
        <div>
          <label className={labelClass}>Organization name</label>
          <input
            className={inputClass}
            value={legalName}
            onChange={(e) => setLegalName(e.target.value)}
            required
          />
        </div>
        <div>
          <label className={labelClass}>Country (ISO-2)</label>
          <input
            className={inputClass}
            value={country}
            maxLength={2}
            onChange={(e) => setCountry(e.target.value)}
            placeholder="NG"
          />
        </div>
        <div>
          <label className={labelClass}>Account type</label>
          <select
            className={inputClass}
            value={accountType}
            onChange={(e) => setAccountType(e.target.value)}
          >
            <option value="">—</option>
            <option value="STUDENT">Student</option>
            <option value="PERSONAL">Personal</option>
            <option value="BUSINESS">Business</option>
            <option value="ORGANIZATION">Organization</option>
          </select>
        </div>
      </div>

      <div className="flex flex-wrap gap-4 text-xs text-neutral-700">
        <label className="inline-flex items-center gap-2">
          <input
            type="checkbox"
            checked={emailVerified}
            onChange={(e) => setEmailVerified(e.target.checked)}
            className="h-3.5 w-3.5 rounded-[0.2rem] border-neutral-300 accent-[#2A5CE6]"
          />
          Email verified
        </label>
        <label className="inline-flex items-center gap-2">
          <input
            type="checkbox"
            checked={onboardingCompleted}
            onChange={(e) => setOnboardingCompleted(e.target.checked)}
            className="h-3.5 w-3.5 rounded-[0.2rem] border-neutral-300 accent-[#2A5CE6]"
          />
          Onboarding completed
        </label>
      </div>

      {message && (
        <p
          className={`rounded-[0.35rem] border px-2.5 py-1.5 text-xs ${
            message.tone === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-700"
              : "border-red-200 bg-red-50 text-red-700"
          }`}
        >
          {message.text}
        </p>
      )}

      <button
        type="submit"
        disabled={saving}
        className="rounded-[0.35rem] bg-black px-4 py-2 text-xs font-semibold text-white transition hover:bg-neutral-800 disabled:opacity-60"
      >
        {saving ? "Saving…" : "Save changes"}
      </button>
    </form>
  );
}
