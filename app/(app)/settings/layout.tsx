// app/(app)/settings/layout.tsx
import SettingsSubNav from "./_components/SettingsSubNav";
import MobileThemeToggle from "./_components/MobileThemeToggle";

export default function SettingsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto w-full min-w-0 max-w-3xl py-2 sm:py-6 lg:py-10">
      <div className="grid min-w-0 grid-cols-1 gap-5 sm:gap-7 lg:grid-cols-[160px_minmax(0,1fr)] lg:gap-24">
        <SettingsSubNav />
        <div className="w-full min-w-0 max-w-[560px] rounded-2xl border border-[#E5E9F2] bg-[#F2F4F8] px-4 py-6 sm:px-10 sm:py-10">
          {children}
          <MobileThemeToggle />
        </div>
      </div>
    </div>
  );
}
