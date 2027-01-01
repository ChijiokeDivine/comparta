// lib/claims/ids.ts
//
// Pure cryptographic + encoding helpers for CompartaClaim. Kept free of DB /
// network access so the exact same functions are used by services, routes
// and unit tests.
//
// Mirrors contracts/CompartaClaim.sol:
//   claimId   = keccak256(abi.encode(sender, salt))
//   emailHash = keccak256(abi.encode(email.trim().toLowerCase(), emailSalt))
//   EIP-712 domain: { name: "CompartaClaim", version: "1", chainId, verifyingContract }
//   LinkClaim(bytes32 claimId,address recipient)
//   EmailClaim(bytes32 claimId,bytes32 emailHash,address recipient,uint256 deadline)

import { Wallet, verifyTypedData } from "ethers";
import {
  AbiCoder,
  getAddress,
  hexlify,
  isAddress,
  isHexString,
  keccak256,
  randomBytes,
  toUtf8Bytes,
  TypedDataEncoder,
} from "ethers";
import type { TypedDataDomain, TypedDataField } from "ethers";

export const CLAIM_EIP712_NAME = "CompartaClaim";
export const CLAIM_EIP712_VERSION = "1";

export const ZERO_BYTES32 =
  "0x0000000000000000000000000000000000000000000000000000000000000000";

export const LINK_CLAIM_TYPES: Record<string, TypedDataField[]> = {
  LinkClaim: [
    { name: "claimId", type: "bytes32" },
    { name: "recipient", type: "address" },
  ],
};

export const EMAIL_CLAIM_TYPES: Record<string, TypedDataField[]> = {
  EmailClaim: [
    { name: "claimId", type: "bytes32" },
    { name: "emailHash", type: "bytes32" },
    { name: "recipient", type: "address" },
    { name: "deadline", type: "uint256" },
  ],
};

const abi = AbiCoder.defaultAbiCoder();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BYTES32_RE = /^0x[0-9a-fA-F]{64}$/;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  const normalized = normalizeEmail(email);
  return normalized.length <= 254 && EMAIL_RE.test(normalized);
}

export function isBytes32(value: unknown): value is string {
  return typeof value === "string" && BYTES32_RE.test(value);
}

export function isPrivateKey(value: unknown): value is string {
  return isHexString(value, 32);
}

/** Random 32-byte hex string (salt, emailSalt). */
export function randomBytes32(): string {
  return hexlify(randomBytes(32));
}

/**
 * Deterministic claim salt for one send attempt. Tying the salt to the
 * client's Idempotency-Key means a retried request resolves to the same
 * on-chain claimId (so a retry can never create two escrows for one send).
 */
export function deriveClaimSalt(orgId: string, idempotencyKey: string): string {
  return keccak256(toUtf8Bytes(`comparta-claim:v1:${orgId}:${idempotencyKey}`));
}

/** claimId = keccak256(abi.encode(sender, salt)) — matches claimIdFor(). */
export function computeClaimId(sender: string, salt: string): string {
  if (!isAddress(sender)) throw new Error("computeClaimId: invalid sender address");
  if (!isBytes32(salt)) throw new Error("computeClaimId: salt must be bytes32");
  return keccak256(abi.encode(["address", "bytes32"], [getAddress(sender), salt]));
}

/**
 * emailHash = keccak256(abi.encode(email.trim().toLowerCase(), emailSalt)).
 * `emailSalt` keeps the recipient address from being trivially guessable
 * from the public chain. bytes32(0) means "link-only, email path disabled".
 */
export function computeEmailHash(email: string, emailSalt: string): string {
  if (!isBytes32(emailSalt)) throw new Error("computeEmailHash: emailSalt must be bytes32");
  return keccak256(
    abi.encode(["string", "bytes32"], [normalizeEmail(email), emailSalt])
  );
}

export interface GeneratedLinkKey {
  privateKey: string;
  address: string;
}

/** Fresh ephemeral key. Only `address` goes on-chain; `privateKey` goes in the link fragment. */
export function generateLinkKey(): GeneratedLinkKey {
  const wallet = Wallet.createRandom();
  if (!wallet.privateKey) throw new Error("Failed to generate link key");
  return { privateKey: wallet.privateKey, address: wallet.address };
}

export function buildClaimDomain(chainId: number, verifyingContract: string): TypedDataDomain {
  if (!isAddress(verifyingContract)) {
    throw new Error("buildClaimDomain: invalid verifyingContract");
  }
  return {
    name: CLAIM_EIP712_NAME,
    version: CLAIM_EIP712_VERSION,
    chainId,
    verifyingContract: getAddress(verifyingContract),
  };
}

export function linkClaimTypedValue(claimId: string, recipient: string): {
  claimId: string;
  recipient: string;
} {
  if (!isBytes32(claimId)) throw new Error("linkClaimTypedValue: claimId must be bytes32");
  if (!isAddress(recipient)) throw new Error("linkClaimTypedValue: invalid recipient");
  return { claimId, recipient: getAddress(recipient) };
}

export function emailClaimTypedValue(input: {
  claimId: string;
  emailHash: string;
  recipient: string;
  deadline: number | bigint;
}): { claimId: string; emailHash: string; recipient: string; deadline: bigint } {
  if (!isBytes32(input.claimId)) throw new Error("emailClaimTypedValue: claimId must be bytes32");
  if (!isBytes32(input.emailHash)) throw new Error("emailClaimTypedValue: emailHash must be bytes32");
  if (!isAddress(input.recipient)) throw new Error("emailClaimTypedValue: invalid recipient");
  return {
    claimId: input.claimId,
    emailHash: input.emailHash,
    recipient: getAddress(input.recipient),
    deadline: BigInt(input.deadline),
  };
}

/** EIP-712 digest the link key / attester signs. Useful for tests + debugging. */
export function claimTypedDataDigest(
  domain: TypedDataDomain,
  primaryType: "LinkClaim" | "EmailClaim",
  value: Record<string, unknown> | { claimId: string; recipient: string }
): string {
  const types = primaryType === "LinkClaim" ? LINK_CLAIM_TYPES : EMAIL_CLAIM_TYPES;
  return TypedDataEncoder.hash(domain, types, value);
}

/** Signs LinkClaim(claimId, recipient) with the ephemeral link key (server tests / tooling). */
export async function signLinkClaim(input: {
  privateKey: string;
  domain: TypedDataDomain;
  claimId: string;
  recipient: string;
}): Promise<string> {
  const wallet = new Wallet(input.privateKey);
  const value = linkClaimTypedValue(input.claimId, input.recipient);
  return wallet.signTypedData(input.domain, LINK_CLAIM_TYPES, value);
}

/** Signs EmailClaim(claimId, emailHash, recipient, deadline) with the attester key. */
export async function signEmailClaim(input: {
  attesterPrivateKey: string;
  domain: TypedDataDomain;
  claimId: string;
  emailHash: string;
  recipient: string;
  deadline: number | bigint;
}): Promise<{ signature: string; signer: string; deadline: bigint }> {
  const wallet = new Wallet(input.attesterPrivateKey);
  const value = emailClaimTypedValue({
    claimId: input.claimId,
    emailHash: input.emailHash,
    recipient: input.recipient,
    deadline: input.deadline,
  });
  const signature = await wallet.signTypedData(input.domain, EMAIL_CLAIM_TYPES, value);
  return { signature, signer: wallet.address, deadline: value.deadline };
}

/** Recovers the signer of a LinkClaim signature, or null if malformed. */
export function recoverLinkClaimSigner(input: {
  domain: TypedDataDomain;
  claimId: string;
  recipient: string;
  signature: string;
}): string | null {
  try {
    const value = linkClaimTypedValue(input.claimId, input.recipient);
    return verifyTypedData(input.domain, LINK_CLAIM_TYPES, value, input.signature);
  } catch {
    return null;
  }
}

/** Recovers the signer of an EmailClaim signature, or null if malformed. */
export function recoverEmailClaimSigner(input: {
  domain: TypedDataDomain;
  claimId: string;
  emailHash: string;
  recipient: string;
  deadline: number | bigint;
  signature: string;
}): string | null {
  try {
    const value = emailClaimTypedValue(input);
    return verifyTypedData(input.domain, EMAIL_CLAIM_TYPES, value, input.signature);
  } catch {
    return null;
  }
}
