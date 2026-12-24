// app/api/admin/auth/login/route.ts

import { NextResponse } from "next/server";
import {
  ADMIN_COOKIE,
  ADMIN_MAX_AGE_SECONDS,
  createAdminToken,
  isTotpConfigured,
  verifyAdminTotp,
  verifyCredentials,
} from "@/lib/admin/auth";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as
    | { email?: unknown; password?: unknown; totp?: unknown }
    | null;

  const email = typeof body?.email === "string" ? body.email : "";
  const password = typeof body?.password === "string" ? body.password : "";
  const totp = typeof body?.totp === "string" ? body.totp : "";

  if (!email || !password || !totp) {
    return NextResponse.json(
      { error: "Email, password, and authenticator code are required." },
      { status: 400 }
    );
  }

  if (!isTotpConfigured()) {
    return NextResponse.json(
      { error: "Admin two-factor authentication is not configured." },
      { status: 503 }
    );
  }

  if (!verifyCredentials(email, password)) {
    return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
  }

  if (!verifyAdminTotp(totp)) {
    return NextResponse.json(
      { error: "Invalid or expired authenticator code." },
      { status: 401 }
    );
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.set({
    name: ADMIN_COOKIE,
    value: createAdminToken(),
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: ADMIN_MAX_AGE_SECONDS,
    secure: new URL(request.url).protocol === "https:",
  });
  return response;
}
