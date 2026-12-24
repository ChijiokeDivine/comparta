"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import {
  LayoutDashboard,
  Users,
  Wallet,
  Megaphone,
  LogOut,
  Menu,
  ShieldCheck,
} from "lucide-react";

const NAV = [
  { href: "/admin", label: "Overview", icon: LayoutDashboard },
  { href: "/admin/users", label: "Users", icon: Users },
  { href: "/admin/money", label: "Money", icon: Wallet },
  { href: "/admin/campaigns", label: "Campaigns", icon: Megaphone },
];

function isActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  if (href === "/admin") return pathname === "/admin";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function titleFor(pathname: string | null): { title: string; subtitle: string } {
  if (pathname?.startsWith("/admin/users")) {
    return { title: "Users", subtitle: "View, edit and understand every account on the platform" };
  }
  if (pathname?.startsWith("/admin/money")) {
    return { title: "Money", subtitle: "Platform-wide inflows, outflows and balances" };
  }
  if (pathname?.startsWith("/admin/campaigns")) {
    return { title: "Campaigns", subtitle: "Build audiences, send emails and track delivery" };
  }
  return { title: "Overview", subtitle: "A live read on users, money and engagement" };
}

export default function AdminShell({
  children,
  adminEmail,
}: {
  children: React.ReactNode;
  adminEmail: string;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { title, subtitle } = titleFor(pathname);

  async function signOut() {
    await fetch("/api/admin/auth/logout", { method: "POST" });
    router.replace("/admin/login");
    router.refresh();
  }

  const sidebar = (
    <div className="flex h-full flex-col bg-[#0a0a0a] text-white">
      <div className="flex h-16 items-center gap-2.5 border-b border-white/10 px-5">
        <span className="flex h-8 w-8 items-center justify-center rounded-[0.35rem] bg-white text-sm font-bold text-black">
          C
        </span>
        <div className="leading-tight">
          <p className="text-sm font-semibold">Comparta</p>
          <p className="text-[10px] uppercase tracking-[0.2em] text-white/40">Admin</p>
        </div>
      </div>

      <nav className="flex-1 space-y-1 px-3 py-5">
        {NAV.map((item) => {
          const active = isActive(pathname, item.href);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setOpen(false)}
              className={`group relative flex items-center gap-3 rounded-[0.35rem] px-3 py-2.5 text-sm transition ${
                active ? "bg-white/10 text-white" : "text-white/60 hover:bg-white/5 hover:text-white"
              }`}
            >
              {active && (
                <span className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-[#2A5CE6]" />
              )}
              <Icon size={17} className={active ? "text-[#6f95ff]" : "text-white/50"} />
              <span className="font-medium">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-white/10 p-3">
        <div className="mb-2 flex items-center gap-2 rounded-[0.35rem] bg-white/5 px-3 py-2.5">
          <ShieldCheck size={16} className="text-[#6f95ff]" />
          <div className="min-w-0">
            <p className="truncate text-xs font-medium text-white">{adminEmail}</p>
            <p className="text-[10px] uppercase tracking-wide text-white/40">Operator</p>
          </div>
        </div>
        <button
          onClick={signOut}
          className="flex w-full items-center gap-3 rounded-[0.35rem] px-3 py-2.5 text-sm text-white/60 transition hover:bg-white/5 hover:text-white"
        >
          <LogOut size={16} />
          Sign out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 md:block">{sidebar}</aside>

      {open && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="absolute inset-0 bg-black/50" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-64">{sidebar}</aside>
        </div>
      )}

      <div className="md:pl-64">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-neutral-200 bg-white/90 px-4 backdrop-blur md:px-8">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setOpen(true)}
              className="rounded-[0.35rem] border border-neutral-200 p-2 text-neutral-600 md:hidden"
              aria-label="Open menu"
            >
              <Menu size={18} />
            </button>
            <div>
              <h1 className="text-base font-semibold leading-tight text-neutral-900">{title}</h1>
              <p className="hidden text-xs text-neutral-500 sm:block">{subtitle}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 rounded-[0.35rem] border border-neutral-200 px-2.5 py-1.5 text-[11px] font-medium text-neutral-500">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
            </span>
            Live
          </div>
        </header>

        <main className="mx-auto max-w-7xl px-4 py-6 md:px-8">{children}</main>
      </div>
    </div>
  );
}
