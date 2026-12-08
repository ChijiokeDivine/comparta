// app/admin/login/page.tsx

import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { ADMIN_COOKIE, getRequestIp, isIpAllowed, verifyAdminToken } from "@/lib/admin/auth";
import AdminLoginForm from "./LoginForm";

export const metadata: Metadata = {
  title: "Admin sign in",
  robots: { index: false, follow: false },
};

export default async function AdminLoginPage() {
  const headerStore = await headers();
  const ip = getRequestIp(headerStore);

  if (!isIpAllowed(ip)) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-neutral-50 px-4">
        <div className="w-full max-w-md rounded-[0.35rem] border border-neutral-200 bg-white p-8 shadow-sm">
          <div className="mb-2 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-[#2A5CE6]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#2A5CE6]" />
            Comparta admin
          </div>
          <h1 className="text-xl font-semibold text-neutral-900">Access restricted</h1>
          <p className="mt-2 text-sm text-neutral-600">
            This console is IP-restricted. Your address <code className="text-neutral-900">{ip}</code>{" "}
            is not on the allowlist. Add it to <code>ADMIN_ALLOWED_IPS</code> to grant access.
          </p>
        </div>
      </main>
    );
  }

  const store = await cookies();
  if (verifyAdminToken(store.get(ADMIN_COOKIE)?.value)) {
    redirect("/admin");
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-neutral-50 px-4">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-[0.35rem] bg-black text-sm font-bold text-white">
            C
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Comparta Admin</h1>
          <p className="mt-1 text-sm text-neutral-500">Operator console — authorised access only.</p>
        </div>
        <div className="rounded-[0.35rem] border border-neutral-200 bg-white p-6 shadow-sm">
          <AdminLoginForm />
        </div>
        <p className="mt-4 text-center text-[11px] text-neutral-400">
          Access is restricted to allowlisted IP addresses.
        </p>
      </div>
    </main>
  );
}
