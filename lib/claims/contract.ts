// lib/claims/contract.ts
//
// Chain access for the deployed CompartaClaim escrow contract.
//
//  - Reads go straight to Arc JSON-RPC through lib/onchain/client.ts.
//  - Org-side writes (approve + createClaim) are submitted through the org's
//    Circle wallet (see lib/claims/create.ts) so the on-chain sender is the
//    org wallet itself.
//  - Recipient-side writes (claimWithLink / claimWithEmail / reclaim) are
//    submitted by a Comparta relayer EOA that pays gas in native USDC, so the
//    recipient needs no wallet balance and no gas. Relayer submission is
//    serialized in-process to avoid nonce races.

import { Contract, Interface, Wallet, getAddress, isAddress } from "ethers";
import type {
  ContractRunner,
  ContractTransactionResponse,
  TypedDataDomain,
} from "ethers";

import { getCircleClient } from "@/lib/circle/client";
import { getNetworkProfile } from "@/lib/config/network";
import { getAppNetwork, getEnv } from "@/lib/env";
import { getProvider } from "@/lib/onchain/client";
import { toCircleIdempotencyKey } from "@/lib/agentWallet";
import { buildClaimDomain, isBytes32 } from "./ids";
import { ClaimError } from "./errors";

/**
 * Deployed CompartaClaim on Arc mainnet (chainId 5042).
 * Deploy tx: 0xab589edc57d8b882fc1e075acb3997368f86a9ee7e0e05f6aacd4e2c84e6f4c8
 * Override per environment with COMPARTA_CLAIM_ADDRESS / COMPARTA_CLAIM_ADDRESS_MAIN.
 */
export const MAINNET_CLAIM_ADDRESS = "0x6f2Dd530bb08577c43a959133B71BF690f905c7b";

/** Fixed on-chain CLAIM_DURATION (7 days). */
export const CLAIM_DURATION_SECONDS = 7 * 24 * 60 * 60;

export const CLAIM_ABI = [
  "function token() view returns (address)",
  "function attester() view returns (address)",
  "function CLAIM_DURATION() view returns (uint64)",
  "function claimIdFor(address sender, bytes32 salt) view returns (bytes32)",
  "function createClaim(bytes32 salt, uint256 amount, address linkKey, bytes32 emailHash) returns (bytes32)",
  "function claimWithLink(bytes32 claimId, address recipient, bytes signature)",
  "function claimWithEmail(bytes32 claimId, address recipient, uint256 deadline, bytes signature)",
  "function reclaim(bytes32 claimId)",
  "function getClaim(bytes32 claimId) view returns (tuple(uint8 status, address sender, uint64 createdAt, uint64 expiresAt, address linkKey, uint256 amount, bytes32 emailHash))",
  "error ZeroAddress()",
  "error ZeroAmount()",
  "error ZeroLinkKey()",
  "error ClaimAlreadyExists(bytes32 claimId)",
  "error ClaimNotFound(bytes32 claimId)",
  "error ClaimNotActive(bytes32 claimId)",
  "error ClaimExpired(bytes32 claimId)",
  "error ClaimNotExpired(bytes32 claimId)",
  "error InvalidRecipient()",
  "error InvalidLinkSignature()",
  "error InvalidEmailSignature()",
  "error EmailClaimNotAllowed(bytes32 claimId)",
  "error SignatureExpired()",
];

export const ERC20_APPROVE_ABI = [
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
];

export const claimInterface = new Interface(CLAIM_ABI);
export const erc20ApproveInterface = new Interface(ERC20_APPROVE_ABI);

export type OnchainClaimStatus = "NONE" | "ACTIVE" | "CLAIMED" | "RECLAIMED";

const ONCHAIN_STATUS: readonly OnchainClaimStatus[] = [
  "NONE",
  "ACTIVE",
  "CLAIMED",
  "RECLAIMED",
];

export interface OnchainClaim {
  claimId: string;
  status: OnchainClaimStatus;
  sender: string;
  createdAt: number;
  expiresAt: number;
  linkKey: string;
  amount: bigint;
  emailHash: string;
}

// ── Configuration ────────────────────────────────────────────────────────

export function getClaimContractAddress(): string {
  const raw = getEnv().COMPARTA_CLAIM_ADDRESS?.trim();
  if (raw) {
    if (!isAddress(raw)) {
      throw new ClaimError(
        "COMPARTA_CLAIM_ADDRESS is not a valid address.",
        "NOT_CONFIGURED"
      );
    }
    return getAddress(raw);
  }
  if (getAppNetwork() === "mainnet") {
    return getAddress(MAINNET_CLAIM_ADDRESS);
  }
  throw new ClaimError(
    "CompartaClaim is not configured for this network. Deploy the contract and set COMPARTA_CLAIM_ADDRESS.",
    "NOT_CONFIGURED"
  );
}

export function getClaimChainId(): number {
  return getNetworkProfile(getAppNetwork()).chainId;
}

export function getClaimDomain(verifyingContract?: string): TypedDataDomain {
  const address = verifyingContract ?? getClaimContractAddress();
  return buildClaimDomain(getClaimChainId(), address);
}

function claimContract(runner?: ContractRunner): Contract {
  return new Contract(getClaimContractAddress(), CLAIM_ABI, runner ?? getProvider());
}

export { claimContract as getClaimContract };

/** ERC-20 interface address the escrow contract pulls USDC from (token()). */
export async function getClaimTokenAddress(): Promise<string> {
  try {
    const token = (await claimContract().token()) as string;
    return getAddress(token);
  } catch (err) {
    throw new ClaimError(
      "Could not read the claim contract's token address.",
      "PROVIDER_ERROR",
      err
    );
  }
}

// ── Reads ────────────────────────────────────────────────────────────────

export async function readOnchainClaim(claimId: string): Promise<OnchainClaim> {
  if (!isBytes32(claimId)) {
    throw new ClaimError("Invalid claim id.", "INVALID_INPUT");
  }
  let res: unknown;
  try {
    res = await claimContract().getClaim(claimId);
  } catch (err) {
    throw new ClaimError("Could not read claim from chain.", "PROVIDER_ERROR", err);
  }
  // ethers Result supports both positional and named access.
  const r = res as unknown as {
    status: bigint | number;
    sender: string;
    createdAt: bigint;
    expiresAt: bigint;
    linkKey: string;
    amount: bigint;
    emailHash: string;
  };
  const idx = Number(r.status);
  const status = ONCHAIN_STATUS[idx];
  if (!status) {
    throw new ClaimError("Unexpected claim status from chain.", "PROVIDER_ERROR");
  }
  return {
    claimId: claimId.toLowerCase(),
    status,
    sender: getAddress(r.sender),
    createdAt: Number(r.createdAt),
    expiresAt: Number(r.expiresAt),
    linkKey: getAddress(r.linkKey),
    amount: BigInt(r.amount),
    emailHash: r.emailHash,
  };
}

export async function getLatestBlockTimestamp(): Promise<number> {
  try {
    const block = await getProvider().getBlock("latest");
    if (!block) throw new Error("no latest block");
    return block.timestamp;
  } catch (err) {
    throw new ClaimError("Could not read latest block.", "PROVIDER_ERROR", err);
  }
}

// ── Keys ─────────────────────────────────────────────────────────────────

/** Attester wallet used to sign EmailClaim authorizations. Signing only. */
export function getAttesterWallet(): Wallet {
  const pk = getEnv().COMPARTA_CLAIM_ATTESTER_PRIVATE_KEY?.trim();
  if (!pk) {
    throw new ClaimError(
      "COMPARTA_CLAIM_ATTESTER_PRIVATE_KEY is not configured.",
      "NOT_CONFIGURED"
    );
  }
  try {
    return new Wallet(pk);
  } catch (err) {
    throw new ClaimError(
      "COMPARTA_CLAIM_ATTESTER_PRIVATE_KEY is not a valid private key.",
      "NOT_CONFIGURED",
      err
    );
  }
}

/** Relayer wallet used to submit recipient-side txs. */
export function getRelayerWallet(): Wallet {
  const env = getEnv();
  const pk =
    env.COMPARTA_CLAIM_RELAYER_PRIVATE_KEY?.trim() ||
    env.COMPARTA_CLAIM_ATTESTER_PRIVATE_KEY?.trim() ||
    env.ONCHAIN_OPERATOR_PRIVATE_KEY?.trim();
  if (!pk) {
    throw new ClaimError(
      "No claim relayer key configured. Set COMPARTA_CLAIM_RELAYER_PRIVATE_KEY.",
      "NOT_CONFIGURED"
    );
  }
  try {
    return new Wallet(pk, getProvider());
  } catch (err) {
    throw new ClaimError(
      "The claim relayer private key is invalid.",
      "NOT_CONFIGURED",
      err
    );
  }
}

/**
 * Refuses to sign with an attester key that the contract would reject
 * (e.g. after an attester rotation that wasn't reflected in env).
 */
export async function assertAttesterMatchesOnchain(attesterAddress: string): Promise<void> {
  let onchainAttester: string;
  try {
    onchainAttester = getAddress((await claimContract().attester()) as string);
  } catch (err) {
    throw new ClaimError("Could not read the contract attester.", "PROVIDER_ERROR", err);
  }
  if (onchainAttester.toLowerCase() !== attesterAddress.toLowerCase()) {
    throw new ClaimError(
      "The configured claim attester key does not match the contract's attester. Refusing to sign.",
      "NOT_CONFIGURED"
    );
  }
}

// ── Circle contract execution (org wallet signs approve + createClaim) ──

export class ClaimTxError extends ClaimError {
  /**
   * True when the transaction definitely did not land on-chain (Circle
   * rejected the submission or reported a terminal failed state). False when
   * the outcome is unknown (timeout / network error after submission) and
   * the caller must reconcile against chain state instead of assuming
   * failure.
   */
  constructor(
    message: string,
    public readonly definite: boolean,
    cause?: unknown
  ) {
    super(message, "PROVIDER_ERROR", cause);
    this.name = "ClaimTxError";
  }
}

const TERMINAL_FAILED_STATES = new Set([
  "FAILED",
  "CANCELLED",
  "CANCELED",
  "DENIED",
  "REJECTED",
  "REVERSED",
]);

/**
 * Runs a contract call from an org's Circle wallet and waits for it to
 * complete. Same custody path as lib/agentWallet.ts#executeContractCall, with
 * an extra `definite` flag on failures so claim creation can distinguish
 * "definitely not created" from "unknown, reconcile on-chain".
 */
export async function executeCircleContractCall(input: {
  walletId: string;
  contractAddress: string;
  callData: string;
  /** Composite key; hashed to a UUID for Circle. Must be stable across retries. */
  idempotencyKey: string;
  refId: string;
}): Promise<{ txHash: string; circleTransactionId: string }> {
  const client = getCircleClient();
  let circleId: string;
  try {
    const created = await client.createContractExecutionTransaction({
      walletId: input.walletId,
      contractAddress: input.contractAddress,
      callData: input.callData as `0x${string}`,
      fee: { type: "level", config: { feeLevel: "MEDIUM" } },
      idempotencyKey: toCircleIdempotencyKey(input.idempotencyKey),
      refId: input.refId,
    });
    const id = created.data?.id;
    if (!id) {
      throw new ClaimTxError("Circle returned no transaction id.", true);
    }
    circleId = id;
  } catch (err) {
    if (err instanceof ClaimTxError) throw err;
    // Rejected before broadcast — no funds moved.
    throw new ClaimTxError("Circle rejected the contract execution.", true, err);
  }

  try {
    const res = await client.getTransaction({
      id: circleId,
      waitForState: "COMPLETE",
      signal: AbortSignal.timeout(180_000),
    });
    const tx = res.data?.transaction;
    const state = (tx?.state ?? "").toUpperCase();
    if (state === "COMPLETE" && tx?.txHash) {
      return { txHash: tx.txHash, circleTransactionId: circleId };
    }
    if (TERMINAL_FAILED_STATES.has(state)) {
      throw new ClaimTxError(
        `Contract execution failed (state ${state}).`,
        true
      );
    }
    throw new ClaimTxError(
      `Contract execution did not complete (state ${state || "UNKNOWN"}).`,
      false
    );
  } catch (err) {
    if (err instanceof ClaimTxError) throw err;
    throw new ClaimTxError(
      "Contract execution outcome is unknown (timed out or network error).",
      false,
      err
    );
  }
}

// ── Relayer transactions ─────────────────────────────────────────────────

let relayerQueue: Promise<unknown> = Promise.resolve();

/** Serializes relayer submissions so concurrent requests never race nonces. */
function enqueueRelayer<T>(task: () => Promise<T>): Promise<T> {
  const run = relayerQueue.then(task, task);
  relayerQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

const REVERT_MESSAGES: Record<string, string> = {
  ClaimNotFound: "This claim doesn't exist.",
  ClaimNotActive: "This claim has already been settled.",
  ClaimExpired: "This claim has expired.",
  ClaimNotExpired: "This claim can't be reclaimed until it expires.",
  InvalidRecipient: "Enter a valid payout wallet address.",
  InvalidLinkSignature: "This claim link is not valid for that wallet.",
  InvalidEmailSignature: "Email claim authorization was rejected.",
  EmailClaimNotAllowed: "This claim can't be claimed by email.",
  SignatureExpired: "The claim authorization expired. Please try again.",
  ClaimAlreadyExists: "This claim already exists.",
};

export interface DecodedClaimRevert {
  name: string;
  message: string;
}

/** Decodes a CompartaClaim custom error from an ethers revert, if present. */
export function decodeClaimRevert(err: unknown): DecodedClaimRevert | null {
  if (!err || typeof err !== "object") return null;
  const e = err as {
    data?: unknown;
    info?: { error?: { data?: unknown } };
    error?: { data?: unknown };
    revert?: { name?: string; args?: unknown[] };
  };
  if (e.revert?.name && REVERT_MESSAGES[e.revert.name]) {
    return { name: e.revert.name, message: REVERT_MESSAGES[e.revert.name] };
  }
  const candidates = [e.data, e.info?.error?.data, e.error?.data];
  for (const data of candidates) {
    if (typeof data !== "string" || !data.startsWith("0x") || data.length < 10) continue;
    try {
      const parsed = claimInterface.parseError(data);
      if (parsed?.name && REVERT_MESSAGES[parsed.name]) {
        return { name: parsed.name, message: REVERT_MESSAGES[parsed.name] };
      }
    } catch {
      // not a claim error — keep looking
    }
  }
  return null;
}

export function describeClaimRevert(err: unknown): string | null {
  return decodeClaimRevert(err)?.message ?? null;
}

function claimErrorCodeForRevert(name: string): ClaimError["code"] {
  switch (name) {
    case "ClaimExpired":
      return "EXPIRED";
    case "ClaimNotExpired":
      return "NOT_EXPIRED";
    case "ClaimNotFound":
      return "NOT_FOUND";
    case "ClaimNotActive":
      return "ALREADY_CLAIMED";
    case "InvalidRecipient":
      return "INVALID_RECIPIENT";
    case "InvalidLinkSignature":
    case "InvalidEmailSignature":
    case "SignatureExpired":
    case "EmailClaimNotAllowed":
      return "INVALID_SIGNATURE";
    default:
      return "INVALID_INPUT";
  }
}

/**
 * Submits a recipient-side claim transaction through the relayer and waits
 * for one confirmation. Reverts are mapped to friendly ClaimErrors.
 */
export async function relayClaimTransaction(
  build: (contract: Contract) => Promise<ContractTransactionResponse>
): Promise<{ txHash: string }> {
  return enqueueRelayer(async () => {
    const relayer = getRelayerWallet();
    const contract = claimContract(relayer);
    try {
      const tx = await build(contract);
      const receipt = await tx.wait(1, 120_000);
      if (!receipt || receipt.status !== 1) {
        throw new ClaimError(
          "The claim transaction was not confirmed on-chain.",
          "PROVIDER_ERROR"
        );
      }
      return { txHash: tx.hash };
    } catch (err) {
      if (err instanceof ClaimError) throw err;
      const decoded = decodeClaimRevert(err);
      if (decoded) {
        throw new ClaimError(
          decoded.message,
          claimErrorCodeForRevert(decoded.name),
          err
        );
      }
      console.error("[claims] relayer transaction failed", err);
      throw new ClaimError(
        "The claim transaction could not be submitted. Please try again.",
        "PROVIDER_ERROR",
        err
      );
    }
  });
}
