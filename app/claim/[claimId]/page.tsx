// app/claim/[claimId]/page.tsx
//
// Public claim page for CompartaClaim escrows ("send USDC to an email").
//
// The claim link emailed to the recipient looks like:
//   https://<app>/claim/<claimId>#<ephemeral-link-private-key>
// The private key lives ONLY in the URL fragment, which browsers never send
// to the server. ClaimClient reads it locally, signs LinkClaim(claimId,
// recipient) in the browser and sends just the signature to be relayed.
//
// Opening the page without the fragment (e.g. the "Verify email & claim"
// link, or after the link was stripped by a mail scanner) falls back to the
// email-OTP path: verify the recipient email, enter a payout wallet, and
// Comparta's attester signs the payout authorization.

import type { Metadata } from "next";

import ClaimClient from "./_components/ClaimClient";

export const metadata: Metadata = {
  title: "Claim your USDC — Comparta",
  description:
    "Someone sent you USDC through Comparta. Choose a wallet address and claim it — no account or gas needed.",
  // Never leak the claim URL (or anything else) as a referrer when the
  // recipient clicks out to a wallet or explorer.
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default async function ClaimPage({
  params,
}: {
  params: Promise<{ claimId: string }>;
}) {
  const { claimId } = await params;
  return <ClaimClient claimId={claimId} />;
}
