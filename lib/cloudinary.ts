// lib/cloudinary.ts
//
// Minimal server-side Cloudinary client for profile picture uploads. Uses
// Cloudinary's REST API directly with a signed upload so we don't need to
// ship the full SDK or expose the API secret to the browser.

import crypto from "node:crypto";
import { getEnv } from "@/lib/env";

const AVATAR_FOLDER = "comparta/avatars";

export class CloudinaryNotConfiguredError extends Error {
  constructor() {
    super("Profile picture uploads are not configured.");
    this.name = "CloudinaryNotConfiguredError";
  }
}

type CloudinaryConfig = {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
};

function getCloudinaryConfig(): CloudinaryConfig | null {
  const env = getEnv();
  const cloudName = env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = env.CLOUDINARY_API_SECRET?.trim();
  if (!cloudName || !apiKey || !apiSecret) return null;
  return { cloudName, apiKey, apiSecret };
}

export function isCloudinaryConfigured(): boolean {
  return getCloudinaryConfig() !== null;
}

function signParams(
  params: Record<string, string>,
  apiSecret: string
): string {
  const toSign = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("&");
  return crypto
    .createHash("sha1")
    .update(`${toSign}${apiSecret}`)
    .digest("hex");
}

export function avatarPublicId(userId: string): string {
  return `${AVATAR_FOLDER}/user-${userId}`;
}

export async function uploadCloudinaryAvatar(
  userId: string,
  file: File
): Promise<{ url: string; publicId: string }> {
  const config = getCloudinaryConfig();
  if (!config) throw new CloudinaryNotConfiguredError();

  const timestamp = Math.floor(Date.now() / 1000).toString();
  const publicId = avatarPublicId(userId);
  const params: Record<string, string> = {
    folder: AVATAR_FOLDER,
    invalidate: "true",
    overwrite: "true",
    public_id: `user-${userId}`,
    timestamp,
  };
  const signature = signParams(params, config.apiSecret);

  const bytes = await file.arrayBuffer();
  const body = new FormData();
  body.append(
    "file",
    new Blob([bytes], { type: file.type || "application/octet-stream" }),
    file.name || "avatar"
  );
  body.append("api_key", config.apiKey);
  body.append("timestamp", timestamp);
  body.append("signature", signature);
  body.append("folder", params.folder);
  body.append("invalidate", params.invalidate);
  body.append("overwrite", params.overwrite);
  body.append("public_id", params.public_id);

  const res = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/image/upload`,
    { method: "POST", body }
  );
  const data = (await res.json().catch(() => null)) as {
    secure_url?: unknown;
    public_id?: unknown;
    error?: { message?: unknown };
  } | null;

  if (!res.ok || typeof data?.secure_url !== "string") {
    const message =
      typeof data?.error?.message === "string"
        ? data.error.message
        : "Upload failed";
    throw new Error(message);
  }

  return {
    url: data.secure_url,
    publicId:
      typeof data.public_id === "string" ? data.public_id : publicId,
  };
}

export async function deleteCloudinaryAvatar(userId: string): Promise<void> {
  const config = getCloudinaryConfig();
  if (!config) return;

  const timestamp = Math.floor(Date.now() / 1000).toString();
  const publicId = avatarPublicId(userId);
  const params: Record<string, string> = {
    invalidate: "true",
    public_id: publicId,
    timestamp,
  };
  const signature = signParams(params, config.apiSecret);

  const body = new FormData();
  body.append("api_key", config.apiKey);
  body.append("timestamp", timestamp);
  body.append("signature", signature);
  body.append("public_id", publicId);
  body.append("invalidate", "true");

  await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/image/destroy`,
    { method: "POST", body }
  ).catch(() => {});
}
