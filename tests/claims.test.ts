// tests/claims.test.ts
//
// Pure unit tests for the CompartaClaim helpers in lib/claims/ids.ts.
// No database, no network, no Circle credentials required.
//
// Mirrors the deployed contract (C:\Users\HP\Desktop\comparta-claim):
//   claimId   = keccak256(abi.encode(sender, salt))
//   emailHash = keccak256(abi.encode(email.trim().toLowerCase(), emailSalt))
//   EIP-712 domain { name: "CompartaClaim", version: "1", chainId, verifyingContract }

import { describe, expect, it } from "vitest";
import { Wallet } from "ethers";

import {
  buildClaimDomain,
  computeClaimId,
  computeEmailHash,
  deriveClaimSalt,
  emailClaimTypedValue,
  generateLinkKey,
  isBytes32,
  isPrivateKey,
  isValidEmail,
  normalizeEmail,
  randomBytes32,
  recoverEmailClaimSigner,
  recoverLinkClaimSigner,
  signEmailClaim,
  signLinkClaim,
  ZERO_BYTES32,
} from "@/lib/claims/ids";

const SENDER = "0x63e34175C538370FC5913E30CB8cAFCdf12C5DB6";
const RECIPIENT = "0x1111111111111111111111111111111111111111";
const CONTRACT = "0x6f2Dd530bb08577c43a959133B71BF690f905c7b";

describe("claim id helpers", () => {
  it("derives a deterministic bytes32 salt per (orgId, idempotencyKey)", () => {
    const a = deriveClaimSalt("org_1", "key-1");
    expect(isBytes32(a)).toBe(true);
    expect(deriveClaimSalt("org_1", "key-1")).toBe(a);
    expect(deriveClaimSalt("org_1", "key-2")).not.toBe(a);
    expect(deriveClaimSalt("org_2", "key-1")).not.toBe(a);
  });

  it("computes a deterministic claimId from sender + salt", () => {
    const salt = randomBytes32();
    const id = computeClaimId(SENDER, salt);
    expect(isBytes32(id)).toBe(true);
    expect(computeClaimId(SENDER.toLowerCase(), salt)).toBe(id);
    expect(computeClaimId(SENDER, randomBytes32())).not.toBe(id);
  });

  it("normalizes emails before hashing (case + whitespace)", () => {
    const emailSalt = randomBytes32();
    expect(normalizeEmail("  Someone@Example.COM ")).toBe("someone@example.com");
    const h1 = computeEmailHash(" Someone@Example.com ", emailSalt);
    const h2 = computeEmailHash("someone@example.com", emailSalt);
    expect(h1).toBe(h2);
    expect(isBytes32(h1)).toBe(true);
    expect(h1).not.toBe(ZERO_BYTES32);
    expect(computeEmailHash("someone@example.com", randomBytes32())).not.toBe(h1);
  });

  it("validates emails", () => {
    expect(isValidEmail("a@b.co")).toBe(true);
    expect(isValidEmail("  A@B.CO ")).toBe(true);
    expect(isValidEmail("not-an-email")).toBe(false);
    expect(isValidEmail("a@b")).toBe(false);
    expect(isValidEmail("a b@c.co")).toBe(false);
  });

  it("generates valid ephemeral link keys", () => {
    const k = generateLinkKey();
    expect(isPrivateKey(k.privateKey)).toBe(true);
    expect(k.address).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(new Wallet(k.privateKey).address).toBe(k.address);
  });
});

describe("EIP-712 signatures", () => {
  const domain = buildClaimDomain(5042, CONTRACT);

  it("recovers the link key that signed LinkClaim(claimId, recipient)", async () => {
    const link = generateLinkKey();
    const claimId = computeClaimId(SENDER, randomBytes32());
    const signature = await signLinkClaim({
      privateKey: link.privateKey,
      domain,
      claimId,
      recipient: RECIPIENT,
    });
    expect(
      recoverLinkClaimSigner({ domain, claimId, recipient: RECIPIENT, signature })?.toLowerCase()
    ).toBe(link.address.toLowerCase());
    // Bound to the recipient: a different payout address recovers someone else.
    const other = recoverLinkClaimSigner({
      domain,
      claimId,
      recipient: "0x2222222222222222222222222222222222222222",
      signature,
    });
    expect(other?.toLowerCase()).not.toBe(link.address.toLowerCase());
  });

  it("recovers the attester that signed EmailClaim", async () => {
    const attester = Wallet.createRandom();
    const claimId = computeClaimId(SENDER, randomBytes32());
    const emailHash = computeEmailHash("someone@example.com", randomBytes32());
    const deadline = 2_000_000_000n;
    const { signature, signer } = await signEmailClaim({
      attesterPrivateKey: attester.privateKey,
      domain,
      claimId,
      emailHash,
      recipient: RECIPIENT,
      deadline,
    });
    expect(signer.toLowerCase()).toBe(attester.address.toLowerCase());
    expect(
      recoverEmailClaimSigner({
        domain,
        claimId,
        emailHash,
        recipient: RECIPIENT,
        deadline,
        signature,
      })?.toLowerCase()
    ).toBe(attester.address.toLowerCase());
    // Bound to the deadline.
    expect(
      recoverEmailClaimSigner({
        domain,
        claimId,
        emailHash,
        recipient: RECIPIENT,
        deadline: deadline + 1n,
        signature,
      })?.toLowerCase()
    ).not.toBe(attester.address.toLowerCase());
  });

  it("keeps the EIP-712 domain pinned to the contract", () => {
    expect(domain).toMatchObject({
      name: "CompartaClaim",
      version: "1",
      chainId: 5042,
      verifyingContract: CONTRACT,
    });
    expect(emailClaimTypedValue({
      claimId: computeClaimId(SENDER, randomBytes32()),
      emailHash: computeEmailHash("a@b.co", randomBytes32()),
      recipient: RECIPIENT,
      deadline: 123,
    }).deadline).toBe(123n);
  });
});
