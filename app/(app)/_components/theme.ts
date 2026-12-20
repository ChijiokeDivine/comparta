// app/(app)/_components/theme.ts
//
// Tiny external store for the light/dark theme preference. Shared by the
// AppShell (applies data-theme, desktop Theme modal) and the mobile-only
// Appearance toggle in Settings so both stay in sync without provider
// plumbing. useSyncExternalStore keeps hydration safe: the first client
// render uses the server snapshot ("system"), then switches to the stored
// preference.
"use client";

import { useSyncExternalStore } from "react";

export type ThemeMode = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

const STORAGE_KEY = "theme";

let cachedTheme: ThemeMode | null = null;
const listeners = new Set<() => void>();

function isThemeMode(value: string | null): value is ThemeMode {
  return value === "light" || value === "dark" || value === "system";
}

function readStoredTheme(): ThemeMode {
  if (typeof window === "undefined") return "system";
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return isThemeMode(saved) ? saved : "system";
  } catch {
    return "system";
  }
}

function getThemeSnapshot(): ThemeMode {
  if (cachedTheme === null) cachedTheme = readStoredTheme();
  return cachedTheme;
}

function getServerThemeSnapshot(): ThemeMode {
  return "system";
}

function emitThemeChange(): void {
  for (const listener of listeners) listener();
}

function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setThemeMode(mode: ThemeMode): void {
  cachedTheme = mode;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, mode);
    } catch {
      // Private mode / storage disabled — the in-memory value still applies.
    }
  }
  emitThemeChange();
}

function getSystemPrefersDark(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function resolveThemeSnapshot(): ResolvedTheme {
  const mode = getThemeSnapshot();
  if (mode === "light" || mode === "dark") return mode;
  return getSystemPrefersDark() ? "dark" : "light";
}

function subscribeResolvedTheme(listener: () => void): () => void {
  const unsubscribeStore = subscribeTheme(listener);
  if (typeof window === "undefined" || !window.matchMedia) return unsubscribeStore;
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener("change", listener);
  return () => {
    unsubscribeStore();
    media.removeEventListener("change", listener);
  };
}

// Keep multiple tabs/windows in sync when the preference changes elsewhere.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY) return;
    cachedTheme = readStoredTheme();
    emitThemeChange();
  });
}

export function useThemeMode(): ThemeMode {
  return useSyncExternalStore(
    subscribeTheme,
    getThemeSnapshot,
    getServerThemeSnapshot
  );
}

export function useResolvedTheme(): ResolvedTheme {
  return useSyncExternalStore(
    subscribeResolvedTheme,
    resolveThemeSnapshot,
    () => "light"
  );
}

export function useTheme(): {
  theme: ThemeMode;
  resolvedTheme: ResolvedTheme;
  setTheme: (mode: ThemeMode) => void;
} {
  const theme = useThemeMode();
  const resolvedTheme = useResolvedTheme();
  return { theme, resolvedTheme, setTheme: setThemeMode };
}
