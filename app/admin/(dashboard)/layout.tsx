// app/admin/(dashboard)/layout.tsx

import { redirect } from "next/navigation";
import { checkAdminAccess, getAdminEmail } from "@/lib/admin/auth";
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

  if (access === "auth") {
    redirect("/admin/login");
  }

  return <AdminShell adminEmail={getAdminEmail()}>{children}</AdminShell>;
}
