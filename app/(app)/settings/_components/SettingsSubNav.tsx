// app/(app)/settings/_components/SettingsSubNav.tsx
"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession } from "next-auth/react";

interface SettingsNavItem {
  href: string;
  label: string;
}

interface SettingsNavGroup {
  label: string;
  items: SettingsNavItem[];
}

function isActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  if (href === "/settings") return pathname === "/settings";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function SettingsSubNav() {
  const pathname = usePathname();
  const { data: session } = useSession();
  const isOwner = session?.user?.role === "OWNER";

  const groups: SettingsNavGroup[] = [
    {
      label: "Workspace",
      items: [{ href: "/settings", label: "Organization" }],
    },
    {
      label: "Account",
      items: [
        { href: "/settings/account", label: "My account" },
        { href: "/settings/limits", label: "Account limits" },
      ],
    },
    ...(isOwner
      ? [
          {
            label: "Developer",
            items: [{ href: "/settings/webhooks", label: "Webhooks" }],
          },
        ]
      : []),
  ];

  const allItems = groups.flatMap((group) => group.items);

  return (
    <>
      {/* Mobile / tablet navigation */}
      <div className="lg:hidden">
        <nav
          aria-label="Settings sections"
          className="scrollbar-hide -mx-1 flex gap-7 overflow-x-auto border-b border-[#E5E9F2] px-1 pb-4"
        >
          {allItems.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`shrink-0 whitespace-nowrap py-1 text-sm transition-colors ${
                  active
                    ? "font-semibold text-[#0B1E3F]"
                    : "text-[#7C8CA6] hover:text-[#0B1E3F]"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Desktop sidebar */}
      <aside className="hidden lg:block">
        <div className="sticky top-10">
          <p className="mb-8 border-b border-[#E5E9F2] pb-5 text-base font-semibold tracking-[-0.01em] text-[#0B1E3F]">
            Settings
          </p>

          <nav aria-label="Settings sections" className="space-y-9">
            {groups.map((group) => (
              <div key={group.label}>
                <p className="mb-2 text-[11px] text-[#7C8CA6]">{group.label}</p>
                <div className="space-y-1">
                  {group.items.map((item) => {
                    const active = isActive(pathname, item.href);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        aria-current={active ? "page" : undefined}
                        className={`block py-1 text-sm transition-colors ${
                          active
                            ? "font-semibold text-[#0B1E3F]"
                            : "text-[#7C8CA6] hover:text-[#0B1E3F]"
                        }`}
                      >
                        {item.label}
                      </Link>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </div>
      </aside>
    </>
  );
}
