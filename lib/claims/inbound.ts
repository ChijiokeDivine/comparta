// lib/claims/inbound.ts
//
// Classifies an inbound Circle wallet notification whose source is the
// CompartaClaim escrow contract, so lib/transfers/receive.ts knows how to
// book it. Funds can leave the escrow contract in three ways:
//
//   • reclaim(claimId)            → expired claim returned to its sender.
//                                   The claims module credits the ORIGINAL
//                                   source bucket; the inbound webhook must
//                                   not also credit the default bucket.
//   • claimWithLink / claimWithEmail paying the SAME org's sending wallet
//                                   → a "self-claim". Net zero for the org:
//                                   the claims module credits the source
//                                   bucket back and records the wallet IN row.
//   • claimWithLink / claimWithEmail paying ANOTHER Comparta wallet
//                                   → an ordinary incoming payment for the
//                                   receiving org; the inbound webhook credits
//                                   its default bucket as usual.
//
// The method is read from the on-chain transaction behind the webhook's tx
// hash. If that read/parse fails we fall back to treating the transfer as
// claim-owned (the legacy skip), because the claims reconciler repairs
// reclaim/self-claim credit while double-crediting cannot be undone.

import { prisma } from "@/lib/db/prisma";
import { getProvider } from "@/lib/onchain/client";
import { claimInterface } from "./contract";

export type ClaimContractInbound =
  | { kind: "reclaim_return"; claimId: string }
  | { kind: "self_claim"; claimId: string }
  | { kind: "external_claim_payout"; claimId: string | null }
  | { kind: "unclassified" };

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Classifies an inbound transfer coming from the CompartaClaim contract.
 * Never throws; returns "unclassified" when the tx can't be read/decoded.
 */
export async function classifyClaimContractInbound(input: {
  txHash: string;
  orgId: string;
  walletAddress: string;
}): Promise<ClaimContractInbound> {
  let data: string | null = null;
  for (let attempt = 0; attempt < 3 && !data; attempt++) {
    try {
      const tx = await getProvider().getTransaction(input.txHash);
      data = tx?.data ?? null;
      if (!data) await sleep(250);
    } catch {
      await sleep(250);
    }
  }
  if (!data) return { kind: "unclassified" };

  let parsed: ReturnType<typeof claimInterface.parseTransaction>;
  try {
    parsed = claimInterface.parseTransaction({ data });
  } catch {
    return { kind: "unclassified" };
  }
  if (!parsed) return { kind: "unclassified" };

  const claimId = String(parsed.args[0] ?? "").toLowerCase();
  if (parsed.name === "reclaim" && /^0x[0-9a-f]{64}$/.test(claimId)) {
    return { kind: "reclaim_return", claimId };
  }

  if (parsed.name === "claimWithLink" || parsed.name === "claimWithEmail") {
    const recipient = String(parsed.args[1] ?? "").toLowerCase();
    const wallet = input.walletAddress.toLowerCase();
    if (!/^0x[0-9a-f]{64}$/.test(claimId)) {
      return { kind: "external_claim_payout", claimId: null };
    }
    const claim = await prisma.claim.findUnique({
      where: { claimId },
      select: { orgId: true, senderAddress: true },
    });
    // A self-claim only exists for a claim owned by this org whose sender
    // wallet is the very wallet that just received the payout.
    if (
      claim &&
      claim.orgId === input.orgId &&
      claim.senderAddress.toLowerCase() === wallet &&
      recipient === wallet
    ) {
      return { kind: "self_claim", claimId };
    }
    return { kind: "external_claim_payout", claimId };
  }

  return { kind: "unclassified" };
}
