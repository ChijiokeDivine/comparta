// scripts/admin-totp.ts
//
// Prints the authenticator-app enrollment details for ADMIN_TOTP_SECRET.
// Run with `pnpm admin:totp`. If no valid secret is configured, generates a
// fresh one and prints the line to add to .env.local / production env.

import dotenv from "dotenv";
import {
  buildOtpauthUri,
  generateTotpSecret,
  isValidTotpSecret,
  normalizeBase32Secret,
} from "../lib/admin/totp";

dotenv.config({ path: ".env.local", quiet: true });
dotenv.config({ path: ".env", quiet: true });

const existing = process.env.ADMIN_TOTP_SECRET ?? "";
const args = new Set(process.argv.slice(2));
const rotate = args.has("--generate") || args.has("--rotate");

if (rotate || !isValidTotpSecret(existing)) {
  const secret = generateTotpSecret();
  console.log(
    rotate
      ? "Generated a fresh ADMIN_TOTP_SECRET:\n"
      : "No valid ADMIN_TOTP_SECRET found. Generated a new one:\n"
  );
  console.log(`ADMIN_TOTP_SECRET=${secret}\n`);
  console.log(
    "Update ADMIN_TOTP_SECRET in .env.local and your production environment, restart/redeploy, then run `pnpm admin:totp` (without flags) to print the enrollment URI."
  );
  process.exit(0);
}

const email = (process.env.ADMIN_EMAIL ?? "admin").trim().toLowerCase();
const secret = normalizeBase32Secret(existing);

console.log("Comparta Admin TOTP enrollment");
console.log("Account:", email);
console.log("Secret: ", secret);
console.log("URI:    ", buildOtpauthUri(secret, email));
console.log(
  "\nIn your authenticator app choose \"Enter a setup key\" (time-based, 6 digits, 30 seconds) and paste the secret."
);
