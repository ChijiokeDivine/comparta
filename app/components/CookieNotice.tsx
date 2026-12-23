"use client";

import { useSyncExternalStore } from "react";

/**
 * Cookie notice
 *
 * How this works:
 * - The notice is shown only when no valid, current-version choice is stored.
 * - Accepting or declining writes a first-party preference cookie (not a
 *   tracker) for 180 days, so the visitor is not asked on every page view.
 * - The choice is versioned: bumping CONSENT_VERSION invalidates older
 *   choices and re-asks everyone. Any future optional script can call
 *   readCookieConsent() and wait for "accepted" before loading.
 *
 * Comparta's current Vercel Web Analytics integration is cookieless, so there
 * are no non-essential trackers to gate behind this notice today.
 */

export type CookieConsent = "accepted" | "declined";

export const COOKIE_CONSENT_COOKIE = "comparta_cookie_consent";
export const COOKIE_CONSENT_EVENT = "comparta:cookie-consent";

const CONSENT_VERSION = "1";
const CONSENT_MAX_AGE_SECONDS = 60 * 60 * 24 * 180;

function parseConsentCookie(): CookieConsent | null {
  if (typeof document === "undefined") return null;

  const prefix = `${COOKIE_CONSENT_COOKIE}=`;
  const entry = document.cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));

  if (!entry) return null;

  let value: string;
  try {
    value = decodeURIComponent(entry.slice(prefix.length));
  } catch {
    return null;
  }

  const [version, choice] = value.split(".");
  if (version !== CONSENT_VERSION) return null;

  return choice === "accepted" || choice === "declined" ? choice : null;
}

/** Read the visitor's current cookie choice, or null if they have not chosen. */
export function readCookieConsent(): CookieConsent | null {
  if (typeof document === "undefined") return null;
  return parseConsentCookie();
}

function saveConsent(choice: CookieConsent) {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  const value = encodeURIComponent(`${CONSENT_VERSION}.${choice}`);

  document.cookie = `${COOKIE_CONSENT_COOKIE}=${value}; Path=/; Max-Age=${CONSENT_MAX_AGE_SECONDS}; SameSite=Lax${secure}`;
  window.dispatchEvent(
    new CustomEvent<CookieConsent>(COOKIE_CONSENT_EVENT, { detail: choice }),
  );
}

function subscribeToConsent(onStoreChange: () => void) {
  const handleVisibilityChange = () => {
    if (document.visibilityState === "visible") onStoreChange();
  };

  window.addEventListener(COOKIE_CONSENT_EVENT, onStoreChange);
  window.addEventListener("focus", onStoreChange);
  document.addEventListener("visibilitychange", handleVisibilityChange);

  return () => {
    window.removeEventListener(COOKIE_CONSENT_EVENT, onStoreChange);
    window.removeEventListener("focus", onStoreChange);
    document.removeEventListener("visibilitychange", handleVisibilityChange);
  };
}

function getConsentSnapshot() {
  return parseConsentCookie() === null;
}

function getServerSnapshot() {
  // Consent lives in the browser, so render nothing during SSR/hydration.
  return false;
}

export function CookieNotice() {
  const visible = useSyncExternalStore(
    subscribeToConsent,
    getConsentSnapshot,
    getServerSnapshot,
  );

  const choose = (choice: CookieConsent) => {
    saveConsent(choice);
  };

  return (
    <div aria-live="polite">
      {visible && (
        <aside
          aria-label="Cookie notice"
          className="cookie-notice-enter fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-4 z-[100] w-[calc(100vw-2rem)] max-w-[352px] border border-[#D9D6CC] bg-[#F4F3EE] p-5 text-[#1B1B18] sm:bottom-6 sm:left-6 sm:p-6"
        >
          <p className="text-[10px] font-semibold uppercase leading-none tracking-[0.18em] text-[#77746A]">
            Cookie notice
          </p>

          <p className="mt-3.5 text-[13px] leading-[1.65] text-[#55534C]">
            Essential cookies keep Comparta secure. Optional cookies help us
            understand how the site is used.
          </p>

          <div className="mt-6 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => choose("declined")}
              className="h-10 cursor-pointer border border-[#C7C4B9] bg-transparent px-4 text-[12px] font-semibold text-[#1B1B18] transition-colors duration-200 hover:border-[#1B1B18] hover:bg-[#EAE8E0] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1B1B18]"
            >
              Decline
            </button>
            <button
              type="button"
              onClick={() => choose("accepted")}
              className="h-10 cursor-pointer border border-[#1B1B18] bg-[#1B1B18] px-4 text-[12px] font-semibold text-[#F4F3EE] transition-colors duration-200 hover:border-[#33322D] hover:bg-[#33322D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1B1B18]"
            >
              Accept
            </button>
          </div>
        </aside>
      )}
    </div>
  );
}
