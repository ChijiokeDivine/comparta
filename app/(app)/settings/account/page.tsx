// app/(app)/settings/account/page.tsx
"use client";

import { useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import {
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  ImageUp,
  Pencil,
  Trash2,
} from "lucide-react";
import { useFeedback } from "@/app/(app)/_components/FeedbackProvider";
import { getInitials } from "@/lib/ui/initials";
import AvatarEditor from "../_components/AvatarEditor";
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
    image?: string | null;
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
  const { update: updateSession } = useSession();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [editor, setEditor] = useState<{
    src: string;
    objectUrl?: string;
  } | null>(null);
  const [editorError, setEditorError] = useState<string | null>(null);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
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
  const [currencyMenuOpen, setCurrencyMenuOpen] = useState(false);
  const currencyMenuRef = useRef<HTMLDivElement | null>(null);

  // Close the custom currency dropdown on outside press or Escape, like the
  // bridge chain picker in the add money modal.
  useEffect(() => {
    if (!currencyMenuOpen) return;
    function onPointerDown(event: PointerEvent) {
      if (!currencyMenuRef.current?.contains(event.target as Node)) {
        setCurrencyMenuOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setCurrencyMenuOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [currencyMenuOpen]);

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
        setAvatarUrl(meResult.value.user?.image ?? null);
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

  function handleAvatarChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setAvatarError(null);
    setEditorError(null);
    if (!file.type.startsWith("image/")) {
      setAvatarError("Choose an image file.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setAvatarError("Image must be 5 MB or smaller.");
      return;
    }

    if (editor?.objectUrl) URL.revokeObjectURL(editor.objectUrl);
    const objectUrl = URL.createObjectURL(file);
    setEditor({ src: objectUrl, objectUrl });
  }

  function handleEditAvatar() {
    if (!avatarUrl) return;
    setAvatarError(null);
    setEditorError(null);
    setEditor({ src: avatarUrl });
  }

  function handleCloseEditor() {
    if (uploadingAvatar) return;
    if (editor?.objectUrl) URL.revokeObjectURL(editor.objectUrl);
    setEditor(null);
    setEditorError(null);
  }

  async function handleAvatarApply(blob: Blob) {
    if (blob.size > 5 * 1024 * 1024) {
      setEditorError("Image must be 5 MB or smaller.");
      return;
    }
    setUploadingAvatar(true);
    setEditorError(null);
    try {
      const formData = new FormData();
      formData.append(
        "file",
        new File([blob], "avatar.jpg", { type: blob.type || "image/jpeg" })
      );
      const res = await fetch("/api/auth/me/avatar", {
        method: "POST",
        body: formData,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setEditorError(data?.error ?? "Could not upload photo");
        return;
      }
      const nextImage = data?.user?.image ?? null;
      setAvatarUrl(nextImage);
      if (editor?.objectUrl) URL.revokeObjectURL(editor.objectUrl);
      setEditor(null);
      setEditorError(null);
      await updateSession({ image: nextImage }).catch(() => {});
    } catch {
      setEditorError("Could not upload photo");
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function handleRemoveAvatar() {
    setAvatarError(null);
    setUploadingAvatar(true);
    try {
      const res = await fetch("/api/auth/me/avatar", { method: "DELETE" });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setAvatarError(data?.error ?? "Could not remove photo");
        return;
      }
      setAvatarUrl(null);
      await updateSession({ image: null }).catch(() => {});
    } catch {
      setAvatarError("Could not remove photo");
    } finally {
      setUploadingAvatar(false);
    }
  }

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
    <>
    <div>
      <SettingsPageHeader title="My account" />

      <SettingsStack>
        <SettingsSection title="Profile">
          <div className="max-w-sm space-y-5">
            <div className="flex items-center gap-4">
              <div className="relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#0B1E3F] text-base font-semibold text-white">
                {avatarUrl ? (
                  <img
                    src={avatarUrl}
                    alt="Profile picture"
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span aria-label="Initials avatar">
                    {getInitials(name, email)}
                  </span>
                )}
              </div>
              <div className="min-w-0">
                <input
                  ref={avatarInputRef}
                  id="avatar-upload"
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  onChange={handleAvatarChange}
                  disabled={uploadingAvatar}
                  className="sr-only"
                  aria-label="Upload profile picture"
                />
                <div className="flex flex-wrap items-center gap-2">
                  {avatarUrl ? (
                    <button
                      type="button"
                      onClick={handleEditAvatar}
                      disabled={uploadingAvatar}
                      aria-label="Edit photo"
                      title="Edit photo"
                      className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#E5E9F2] bg-white text-[#3E4A6B] transition-colors hover:bg-[#F7F8FB] hover:text-[#0B1E3F] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2A5CE6]/40 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Pencil size={15} />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => avatarInputRef.current?.click()}
                    disabled={uploadingAvatar}
                    aria-label={
                      uploadingAvatar
                        ? "Uploading photo"
                        : avatarUrl
                          ? "Change photo"
                          : "Upload photo"
                    }
                    title={
                      uploadingAvatar
                        ? "Uploading photo"
                        : avatarUrl
                          ? "Change photo"
                          : "Upload photo"
                    }
                    className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#E5E9F2] bg-white text-[#3E4A6B] transition-colors hover:bg-[#F7F8FB] hover:text-[#0B1E3F] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2A5CE6]/40 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {uploadingAvatar ? (
                      <ButtonSpinner />
                    ) : (
                      <ImageUp size={15} />
                    )}
                  </button>
                  {avatarUrl && !uploadingAvatar ? (
                    <button
                      type="button"
                      onClick={handleRemoveAvatar}
                      aria-label="Remove photo"
                      title="Remove photo"
                      className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#E5E9F2] bg-white text-[#7C8CA6] transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500/40 focus-visible:ring-offset-2"
                    >
                      <Trash2 size={15} />
                    </button>
                  ) : null}
                </div>
                <p className="mt-1.5 text-xs text-[#7C8CA6]">
                  JPG, PNG, WebP or GIF up to 5 MB.
                </p>
              </div>
            </div>
            {avatarError ? (
              <FormMessage tone="error">{avatarError}</FormMessage>
            ) : null}
          </div>

          <form onSubmit={handleSaveName} className="mt-6 max-w-sm space-y-5">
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
            <div ref={currencyMenuRef} className="relative">
              <label htmlFor="displayCountry" className="sr-only">
                Currency
              </label>
              <button
                id="displayCountry"
                type="button"
                onClick={() => setCurrencyMenuOpen((open) => !open)}
                disabled={countriesLoading || savingPrefs}
                aria-haspopup="listbox"
                aria-expanded={currencyMenuOpen}
                className={`flex w-full items-center justify-between gap-3 rounded-lg border bg-white px-4 py-2.5 text-left text-base transition-colors disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm ${
                  currencyMenuOpen
                    ? "border-[#2A5CE6] ring-2 ring-[#EEF3FF]"
                    : "border-[#E5E9F2] hover:border-[#C9D4E8]"
                }`}
              >
                {selectedCountry ? (
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className="shrink-0 text-base leading-none"
                    >
                      {selectedCountry.flag}
                    </span>
                    <span className="min-w-0 truncate">
                      <span className="font-semibold text-[#0B1E3F]">
                        {selectedCountry.currencyCode}
                      </span>
                      <span className="text-[#7C8CA6]">
                        {" "}
                        — {selectedCountry.currencyName}
                      </span>
                    </span>
                  </span>
                ) : (
                  <span className="text-[#7C8CA6]">
                    {countriesLoading ? "Loading…" : "Select currency"}
                  </span>
                )}
                <ChevronDown
                  aria-hidden="true"
                  size={16}
                  className={`shrink-0 text-[#7C8CA6] transition-transform ${
                    currencyMenuOpen ? "rotate-180" : ""
                  }`}
                />
              </button>

              {currencyMenuOpen && (
                <div
                  role="listbox"
                  aria-label="Currency"
                  className="absolute left-0 right-0 top-full z-30 mt-2 max-h-64 overflow-y-auto rounded-xl border border-[#E5E9F2] bg-white p-1.5 shadow-[0_16px_36px_-14px_rgba(11,30,63,0.28)]"
                >
                  {currencyOptions.map((c) => {
                    const selected = c.code === countryCode;
                    return (
                      <button
                        key={c.code}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onClick={() => {
                          setCountryCode(c.code);
                          setPrefsSaved(false);
                          if (prefsError) setPrefsError(null);
                          setCurrencyMenuOpen(false);
                        }}
                        className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-left text-sm transition-colors ${
                          selected
                            ? "bg-[#EEF3FF]"
                            : "hover:bg-[#F7F8FB]"
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className="shrink-0 text-base leading-none"
                        >
                          {c.flag}
                        </span>
                        <span className="min-w-0 flex-1 truncate">
                          <span
                            className={`font-semibold ${
                              selected ? "text-[#0B1E3F]" : "text-[#3E4A6B]"
                            }`}
                          >
                            {c.currencyCode}
                          </span>
                          <span className="text-[#7C8CA6]">
                            {" "}
                            — {c.currencyName}
                          </span>
                        </span>
                        {selected && (
                          <Check
                            size={14}
                            strokeWidth={3}
                            className="shrink-0 text-[#2A5CE6]"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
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
    {editor ? (
      <AvatarEditor
        key={editor.src}
        src={editor.src}
        busy={uploadingAvatar}
        error={editorError}
        onCancel={handleCloseEditor}
        onApply={handleAvatarApply}
      />
    ) : null}
    </>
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
