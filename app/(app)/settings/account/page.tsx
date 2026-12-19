// app/(app)/settings/account/page.tsx
"use client";

import { useEffect, useState } from "react";
import { ChevronDown, Eye, EyeOff } from "lucide-react";
import { useFeedback } from "@/app/(app)/_components/FeedbackProvider";
import {
  ButtonSpinner,
  FormMessage,
  SettingsField,
  SettingsPageHeader,
  SettingsSection,
  SettingsStack,
  Skeleton,
  ToggleRow,
  btn3dPrimaryStyle,
  primaryButtonClass,
  secondaryButtonClass,
  settingsInputClass,
  settingsSelectClass,
} from "../_components/SettingsUI";

const CURRENCY_PICKS = [
  { code: "USD", country: "US" },
  { code: "EUR", country: "DE" },
  { code: "GBP", country: "GB" },
  { code: "JPY", country: "JP" },
  { code: "CHF", country: "CH" },
  { code: "CAD", country: "CA" },
  { code: "NGN", country: "NG" },
  { code: "KES", country: "KE" },
  { code: "GHS", country: "GH" },
] as const;

function buildCurrencyOptions(
  countries: CountryOption[],
  keep?: CountryOption | null
): CountryOption[] {
  const options: CountryOption[] = [];
  for (const pick of CURRENCY_PICKS) {
    const matches = countries.filter((c) => c.currencyCode === pick.code);
    const chosen =
      matches.find((c) => c.code === pick.country) ?? matches[0];
    if (chosen) options.push(chosen);
  }
  if (keep && !options.some((o) => o.currencyCode === keep.currencyCode)) {
    options.push(keep);
  }
  return options;
}

interface CountryOption {
  code: string;
  name: string;
  currencyCode: string;
  currencyName: string;
  currencySymbol: string;
  flag: string;
  supported: boolean;
}

interface MeResponse {
  user?: {
    name?: string | null;
    email?: string | null;
  };
}

interface OrgCountryResponse {
  organization?: {
    country?: string | null;
  } | null;
}

function AccountSettingsSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading account settings"
    >
      <div className="mb-12 sm:mb-14">
        <Skeleton className="h-6 w-32" />
      </div>
      <div className="space-y-12 sm:space-y-16">
        {[0, 1, 2, 3].map((i) => (
          <div key={i}>
            <Skeleton className="h-4 w-28" />
            <Skeleton className="mt-5 h-10 w-full max-w-sm" />
            <Skeleton className="mt-4 h-10 w-full max-w-sm" />
            <Skeleton className="mt-5 h-9 w-24" />
          </div>
        ))}
      </div>
    </div>
  );
}

export default function AccountSettingsPage() {
  const { sound, haptics, toggleSound, toggleHaptics } = useFeedback();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [savedName, setSavedName] = useState("");
  const [loading, setLoading] = useState(true);
  const [savingName, setSavingName] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [nameSaved, setNameSaved] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSaved, setPasswordSaved] = useState(false);

  const [countryCode, setCountryCode] = useState("");
  const [savedCountryCode, setSavedCountryCode] = useState("");
  const [countries, setCountries] = useState<CountryOption[]>([]);
  const [countriesLoading, setCountriesLoading] = useState(true);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [prefsError, setPrefsError] = useState<string | null>(null);
  const [prefsSaved, setPrefsSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      const [meResult, countriesResult, orgResult] = await Promise.allSettled([
        fetch("/api/auth/me").then(async (res) => {
          const data = (await res.json().catch(() => null)) as MeResponse | null;
          if (!res.ok || !data?.user) throw new Error("Failed to load profile");
          return data;
        }),
        fetch("/api/countries").then(async (res) => {
          if (!res.ok) return [] as CountryOption[];
          return ((await res.json().catch(() => [])) ?? []) as CountryOption[];
        }),
        fetch("/api/org").then(async (res) => {
          if (!res.ok) return null;
          return (await res.json().catch(() => null)) as OrgCountryResponse | null;
        }),
      ]);

      if (cancelled) return;

      if (meResult.status === "fulfilled") {
        const nextName = meResult.value.user?.name ?? "";
        setName(nextName);
        setSavedName(nextName);
        setEmail(meResult.value.user?.email ?? "");
      } else {
        setNameError("Failed to load profile.");
      }

      if (countriesResult.status === "fulfilled") {
        setCountries(countriesResult.value);
      }
      const allCountries =
        countriesResult.status === "fulfilled" ? countriesResult.value : [];

      if (
        orgResult.status === "fulfilled" &&
        orgResult.value?.organization?.country
      ) {
        const code = orgResult.value.organization.country;
        const current =
          allCountries.find((c) => c.code === code) ?? null;
        const options = buildCurrencyOptions(allCountries, current);
        const chosen =
          options.find((c) => c.code === code) ??
          options.find((c) => c.currencyCode === current?.currencyCode) ??
          current;
        const nextCode = chosen?.code ?? code;
        setCountryCode(nextCode);
        setSavedCountryCode(nextCode);
      }

      setCountriesLoading(false);
      setLoading(false);
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSaveName(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError("Name is required.");
      return;
    }

    setNameError(null);
    setNameSaved(false);
    setSavingName(true);
    try {
      const res = await fetch("/api/auth/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setNameError(data?.error ?? "Could not save changes");
        return;
      }
      const nextName = data?.user?.name ?? trimmed;
      setName(nextName);
      setSavedName(nextName);
      setNameSaved(true);
    } catch {
      setNameError("Could not save changes");
    } finally {
      setSavingName(false);
    }
  }

  async function handleChangePassword(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPasswordError(null);
    setPasswordSaved(false);

    if (newPassword.length < 10) {
      setPasswordError("New password must be at least 10 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("New passwords don't match.");
      return;
    }

    setSavingPassword(true);
    try {
      const res = await fetch("/api/auth/me/password", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setPasswordError(data?.error ?? "Could not change password");
        return;
      }
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordSaved(true);
    } catch {
      setPasswordError("Could not change password");
    } finally {
      setSavingPassword(false);
    }
  }

  async function handleSavePreferences(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPrefsError(null);
    setPrefsSaved(false);

    if (!countryCode) {
      setPrefsError("Please select a country");
      return;
    }
    const country = countries.find((c) => c.code === countryCode);
    if (!country) {
      setPrefsError("Invalid country selection");
      return;
    }

    setSavingPrefs(true);
    try {
      const res = await fetch("/api/org", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          country: country.code,
          preferredCurrencyCode: country.currencyCode,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const issues: string[] = [];
        if (
          data?.issues?.fieldErrors &&
          typeof data.issues.fieldErrors === "object"
        ) {
          for (const [k, v] of Object.entries(
            data.issues.fieldErrors as Record<string, unknown>
          )) {
            if (Array.isArray(v)) issues.push(`${k}: ${v.join(", ")}`);
          }
        }
        if (data?.issues?.formErrors && Array.isArray(data.issues.formErrors)) {
          for (const e of data.issues.formErrors as string[]) issues.push(e);
        }
        setPrefsError(
          issues.length
            ? issues.join(", ")
            : (data?.error ?? "Could not save preferences")
        );
        return;
      }
      setSavedCountryCode(country.code);
      setPrefsSaved(true);
    } catch {
      setPrefsError("Could not save preferences");
    } finally {
      setSavingPrefs(false);
    }
  }

  const selectedCountry = countries.find((c) => c.code === countryCode);
  const currencyOptions = buildCurrencyOptions(countries, selectedCountry);
  const prefsChanged =
    Boolean(countryCode) && countryCode !== savedCountryCode;

  if (loading) return <AccountSettingsSkeleton />;

  return (
    <div>
      <SettingsPageHeader title="My account" />

      <SettingsStack>
        <SettingsSection title="Profile">
          <form onSubmit={handleSaveName} className="max-w-sm space-y-5">
            <SettingsField htmlFor="email" label="Email">
              <input
                id="email"
                value={email}
                disabled
                className={settingsInputClass}
              />
            </SettingsField>

            <SettingsField htmlFor="name" label="Full name">
              <input
                id="name"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setNameSaved(false);
                  if (nameError) setNameError(null);
                }}
                autoComplete="name"
                maxLength={200}
                className={settingsInputClass}
              />
            </SettingsField>

            {nameError ? <FormMessage tone="error">{nameError}</FormMessage> : null}

            <div className="flex flex-wrap items-center gap-4">
              <button
                type="submit"
                disabled={
                  savingName || !name.trim() || name.trim() === savedName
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
          </form>
        </SettingsSection>

        <SettingsSection title="Currency">
          <form onSubmit={handleSavePreferences} className="max-w-sm space-y-5">
            <div className="relative">
              <label htmlFor="displayCountry" className="sr-only">
                Currency
              </label>
              {selectedCountry ? (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-base leading-none"
                >
                  {selectedCountry.flag}
                </span>
              ) : null}
              <select
                id="displayCountry"
                value={countryCode}
                disabled={countriesLoading || savingPrefs}
                onChange={(e) => {
                  setCountryCode(e.target.value);
                  setPrefsSaved(false);
                  if (prefsError) setPrefsError(null);
                }}
                className={`${settingsSelectClass} ${
                  selectedCountry ? "pl-10" : ""
                }`}
              >
                <option value="" disabled>
                  {countriesLoading ? "Loading…" : "Select currency"}
                </option>
                {currencyOptions.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.flag} {c.currencyCode} — {c.currencyName}
                  </option>
                ))}
              </select>
              <ChevronDown
                aria-hidden="true"
                size={15}
                className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-[#7C8CA6]"
              />
            </div>

            {prefsError ? <FormMessage tone="error">{prefsError}</FormMessage> : null}

            <div className="flex flex-wrap items-center gap-4">
              <button
                type="submit"
                disabled={
                  savingPrefs ||
                  countriesLoading ||
                  !countryCode ||
                  !prefsChanged
                }
                className={secondaryButtonClass}
              >
                {savingPrefs ? (
                  <>
                    <ButtonSpinner />
                    Saving…
                  </>
                ) : (
                  "Save"
                )}
              </button>
              {prefsSaved ? (
                <FormMessage tone="success">Saved.</FormMessage>
              ) : null}
            </div>
          </form>
        </SettingsSection>

        <SettingsSection title="Sound & vibration">
          <div className="max-w-sm divide-y divide-[#F2F4F8]">
            <ToggleRow
              label="Sound"
              checked={sound}
              onChange={toggleSound}
            />
            <ToggleRow
              label="Vibration"
              checked={haptics}
              onChange={toggleHaptics}
            />
          </div>
        </SettingsSection>

        <SettingsSection title="Password">
          <form onSubmit={handleChangePassword} className="max-w-sm space-y-5">
            <PasswordInput
              id="currentPassword"
              label="Current password"
              value={currentPassword}
              onChange={(value) => {
                setCurrentPassword(value);
                setPasswordSaved(false);
                if (passwordError) setPasswordError(null);
              }}
              autoComplete="current-password"
            />

            <PasswordInput
              id="newPassword"
              label="New password"
              value={newPassword}
              onChange={(value) => {
                setNewPassword(value);
                setPasswordSaved(false);
                if (passwordError) setPasswordError(null);
              }}
              autoComplete="new-password"
              minLength={10}
              hint="At least 10 characters."
            />

            <PasswordInput
              id="confirmPassword"
              label="Confirm password"
              value={confirmPassword}
              onChange={(value) => {
                setConfirmPassword(value);
                setPasswordSaved(false);
                if (passwordError) setPasswordError(null);
              }}
              autoComplete="new-password"
              minLength={10}
            />

            {passwordError ? (
              <FormMessage tone="error">{passwordError}</FormMessage>
            ) : null}

            <div className="flex flex-wrap items-center gap-4">
              <button
                type="submit"
                disabled={
                  savingPassword ||
                  !currentPassword ||
                  !newPassword ||
                  !confirmPassword
                }
                className={secondaryButtonClass}
              >
                {savingPassword ? (
                  <>
                    <ButtonSpinner />
                    Updating…
                  </>
                ) : (
                  "Update password"
                )}
              </button>
              {passwordSaved ? (
                <FormMessage tone="success">Updated.</FormMessage>
              ) : null}
            </div>
          </form>
        </SettingsSection>
      </SettingsStack>
    </div>
  );
}

function PasswordInput({
  id,
  label,
  value,
  onChange,
  autoComplete,
  minLength,
  hint,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  minLength?: number;
  hint?: string;
}) {
  const [visible, setVisible] = useState(false);

  return (
    <SettingsField htmlFor={id} label={label} hint={hint}>
      <div className="relative">
        <input
          id={id}
          type={visible ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          minLength={minLength}
          className={`${settingsInputClass} pr-11`}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? "Hide password" : "Show password"}
          aria-pressed={visible}
          className="absolute right-2 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-[#7C8CA6] transition-colors hover:bg-[#F2F4F8] hover:text-[#0B1E3F] focus-visible:outline-2 focus-visible:outline-[#0B1E3F]"
        >
          {visible ? (
            <EyeOff aria-hidden="true" size={16} />
          ) : (
            <Eye aria-hidden="true" size={16} />
          )}
        </button>
      </div>
    </SettingsField>
  );
}
