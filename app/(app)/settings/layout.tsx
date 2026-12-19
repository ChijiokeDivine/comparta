// app/(app)/settings/layout.tsx
import SettingsSubNav from "./_components/SettingsSubNav";

export default function SettingsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-3xl py-4 sm:py-10">
      <div className="grid gap-10 lg:grid-cols-[160px_minmax(0,1fr)] lg:gap-24">
        <SettingsSubNav />
        <div className="min-w-0 max-w-[560px] rounded-2xl border border-[#E5E9F2] bg-[#F2F4F8] px-6 py-8 sm:px-10 sm:py-10">
          {children}
        </div>
      </div>
    </div>
  );
}
