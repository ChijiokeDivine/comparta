// app/admin/(dashboard)/layout.tsx

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { checkAdminAccess, getAdminEmail, getRequestIp } from "@/lib/admin/auth";
import AdminShell from "./_components/AdminShell";

export const metadata = {
  title: { default: "Admin", template: "%s | Comparta Admin" },
  robots: { index: false, follow: false },
};

export default async function AdminDashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const access = await checkAdminAccess();

  if (access === "ip") {
    const headerStore = await headers();
    const ip = getRequestIp(headerStore);
    return (
      <main className="flex min-h-screen items-center justify-center bg-neutral-50 px-4">
        <div className="w-full max-w-md rounded-[0.35rem] border border-neutral-200 bg-white p-8 shadow-sm">
          <div className="mb-2 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-[#2A5CE6]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#2A5CE6]" />
            Comparta admin
          </div>
          <h1 className="text-xl font-semibold text-neutral-900">Access restricted</h1>
          <p className="mt-2 text-sm text-neutral-600">
            This console is IP-restricted. Your address{" "}
            <code className="text-neutral-900">{ip}</code> is not on the allowlist. Add it to{" "}
            <code className="text-neutral-900">ADMIN_ALLOWED_IPS</code> to continue.
          </p>
        </div>
      </main>
    );
  }

  if (access === "auth") {
    redirect("/admin/login");
  }

  return <AdminShell adminEmail={getAdminEmail()}>{children}</AdminShell>;
}
