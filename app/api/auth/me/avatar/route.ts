// app/api/auth/me/avatar/route.ts
//
// Upload / remove the signed-in user's profile picture. Images are stored in
// Cloudinary and the resulting secure URL is saved on User.image.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { requireAuth, UnauthenticatedError } from "@/lib/auth/kyb-gate";
import {
  CloudinaryNotConfiguredError,
  deleteCloudinaryAvatar,
  uploadCloudinaryAvatar,
} from "@/lib/cloudinary";

export const runtime = "nodejs";

const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

export async function POST(req: Request) {
  try {
    const { userId } = await requireAuth();

    const formData = await req.formData().catch(() => null);
    const file = formData?.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "Choose an image to upload." },
        { status: 400 }
      );
    }
    if (!ALLOWED_TYPES.has(file.type)) {
      return NextResponse.json(
        { error: "Upload a JPG, PNG, WebP or GIF image." },
        { status: 400 }
      );
    }
    if (file.size === 0) {
      return NextResponse.json(
        { error: "The selected image is empty." },
        { status: 400 }
      );
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json(
        { error: "Image must be 5 MB or smaller." },
        { status: 413 }
      );
    }

    const { url } = await uploadCloudinaryAvatar(userId, file);

    const user = await prisma.user.update({
      where: { id: userId },
      data: { image: url },
      select: { id: true, name: true, email: true, image: true },
    });

    return NextResponse.json({ user });
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (err instanceof CloudinaryNotConfiguredError) {
      return NextResponse.json({ error: err.message }, { status: 500 });
    }
    console.error("[auth/me/avatar] upload failed", err);
    return NextResponse.json(
      { error: "Could not upload profile picture." },
      { status: 500 }
    );
  }
}

export async function DELETE() {
  try {
    const { userId } = await requireAuth();

    const user = await prisma.user.update({
      where: { id: userId },
      data: { image: null },
      select: { id: true, name: true, email: true, image: true },
    });

    await deleteCloudinaryAvatar(userId);
    return NextResponse.json({ user });
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[auth/me/avatar] remove failed", err);
    return NextResponse.json(
      { error: "Could not remove profile picture." },
      { status: 500 }
    );
  }
}
