// app/admin/login/page.tsx

import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  ADMIN_COOKIE,
  isTotpConfigured,
  verifyAdminToken,
} from "@/lib/admin/auth";
import AdminLoginForm from "./LoginForm";

export const metadata: Metadata = {
  title: "Admin sign in",
  robots: { index: false, follow: false },
};

export default async function AdminLoginPage() {
  if (!isTotpConfigured()) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-neutral-50 px-4">
        <div className="w-full max-w-md rounded-[0.35rem] border border-neutral-200 bg-white p-8 shadow-sm">
          <div className="mb-2 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-[#2A5CE6]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#2A5CE6]" />
            Comparta admin
          </div>
          <h1 className="text-xl font-semibold text-neutral-900">Sign-in unavailable</h1>
          <p className="mt-2 text-sm text-neutral-600">
            Two-factor authentication is not configured. Set a valid base32{" "}
            <code className="text-neutral-900">ADMIN_TOTP_SECRET</code> and restart the
            deployment.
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
          <p className="mt-1 text-sm text-neutral-500">Operator console - authorised access only.</p>
        </div>
        <div className="rounded-[0.35rem] border border-neutral-200 bg-white p-6 shadow-sm">
          <AdminLoginForm />
        </div>
        <p className="mt-4 text-center text-[11px] text-neutral-400">
          Protected by a password and a 6-digit authenticator code.
        </p>
      </div>
    </main>
  );
}
