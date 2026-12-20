// app/(app)/settings/_components/MobileThemeToggle.tsx
//
// Mobile-only light/dark switch shown at the bottom of every Settings page.
// Desktop already exposes Theme in the top-right account menu, so this stays
// hidden from md up (the same breakpoint where that menu appears).
"use client";

import { useTheme } from "@/app/(app)/_components/theme";
import { ToggleRow } from "./SettingsUI";

export default function MobileThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const isDark = resolvedTheme === "dark";

  return (
    <div className="mt-8 border-t border-[#E5E9F2] pt-8 md:hidden">
      <h2 className="text-sm font-semibold text-[#0B1E3F]">Appearance</h2>
      <p className="mt-1.5 max-w-[52ch] text-xs leading-relaxed text-[#7C8CA6]">
        Choose how Comparta looks on this device.
      </p>
      <div className="mt-3">
        <ToggleRow
          label="Dark mode"
          description={
            isDark
              ? "Dark colours are on."
              : "Light colours are on."
          }
          checked={isDark}
          onChange={() => setTheme(isDark ? "light" : "dark")}
        />
      </div>
    </div>
  );
}
