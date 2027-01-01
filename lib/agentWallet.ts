// lib/agentWallet.ts
//
// Server-side helpers for the deployed CompartaAgentWallet contract.
//
// Reads go straight to Arc over JSON-RPC. Writes are submitted through the
// org's Circle Developer-Controlled Wallet (SCA) with raw calldata, so the
// caller on-chain is always the org wallet — the same address that owns
// the contract when it is deployed with OWNER_ADDRESS set to that wallet.
//
// Funding keeps the same invariant as every other money-moving flow here:
// the ledger bucket is debited ONLY after the on-chain `fund` transaction
// reaches COMPLETE.

import { Contract, Interface, ZeroAddress, getAddress, id as keccakId, isAddress, keccak256, toUtf8Bytes } from "ethers";
import { createHash, randomUUID } from "node:crypto";

import { getCircleClient } from "@/lib/circle/client";
import { createWalletForAgent, getUsdcBalance } from "@/lib/circle/wallets";
import { toDecimalString, toSmallestUnit } from "@/lib/circle/amount";
import { explorerTxUrl } from "@/lib/config/networkProfiles";
import { prisma } from "@/lib/db/prisma";
import { getEnv, getAppNetwork } from "@/lib/env";
import { InsufficientBalanceError, getBalance, recordEntry } from "@/lib/ledger/engine";
import { getProvider } from "@/lib/onchain/client";

const AGENT_WALLET_ABI = [
  "function token() view returns (address)",
  "function owner() view returns (address)",
  "function guardian() view returns (address)",
  "function paused() view returns (bool)",
  "function totalFunded() view returns (uint256)",
  "function totalSpent() view returns (uint256)",
  "function totalWithdrawn() view returns (uint256)",
  "function trackedBalance() view returns (uint256)",
  "function agents(address) view returns (bool active, bool restrictRecipients, uint64 expiresAt, uint128 perTxLimit)",
  "function getWindows(address) view returns (tuple(uint32 period, uint128 limit)[])",
  "function windowStatus(address) view returns (tuple(uint32 period, uint128 limit, uint128 spent, uint64 resetsAt)[])",
  "function remainingAllowance(address) view returns (uint256)",
  "function instructions(address) view returns (string)",
  "function instructionsVersion(address) view returns (uint32)",
  "function isAllowedRecipient(address, address) view returns (bool)",
  "function fund(bytes32 bucketId, uint256 amount)",
  "function withdraw(address to, uint256 amount, bytes32 bucketId)",
  "function pay(address to, uint256 amount, bytes32 ref)",
  "function setPolicy(address agent, uint64 expiresAt, uint128 perTxLimit, bool restrictRecipients, tuple(uint32 period, uint128 limit)[] windows)",
  "function setAllowedRecipients(address agent, address[] recipients, bool allowed)",
  "function setInstructions(address agent, string text)",
  "function setAgentActive(address agent, bool active)",
  "function setGuardian(address newGuardian)",
  "function pause()",
  "function unpause()",
];

const AGENT_WALLET_FACTORY_ABI = [
  "function createAgentWallet() returns (address)",
  "function walletOf(address) view returns (address)",
  "function token() view returns (address)",
  "function walletCount() view returns (uint256)",
];

const ERC20_ABI = [
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address) view returns (uint256)",
];

const agentWalletInterface = new Interface(AGENT_WALLET_ABI);
const erc20Interface = new Interface(ERC20_ABI);
const factoryInterface = new Interface(AGENT_WALLET_FACTORY_ABI);

export type AgentWalletErrorCode =
  | "NOT_CONFIGURED"
  | "INVALID_INPUT"
  | "NO_WALLET"
  | "INSUFFICIENT_LEDGER"
  | "INSUFFICIENT_ONCHAIN"
  | "LIMIT_EXCEEDED"
  | "AGENT_BLOCKED"
  | "NOT_OWNER"
  | "PROVIDER_ERROR"
  | "LEDGER_FAILED";

export class AgentWalletError extends Error {
  constructor(
    message: string,
    public readonly code: AgentWalletErrorCode,
    public readonly cause?: unknown
  ) {
    super(message);
    this.name = "AgentWalletError";
  }
}

export function getAgentWalletFactoryAddress(): string {
  const raw = getEnv().AGENT_WALLET_FACTORY_ADDRESS;
  if (!raw) {
    throw new AgentWalletError(
      "AGENT_WALLET_FACTORY_ADDRESS is not configured for this environment.",
      "NOT_CONFIGURED"
    );
  }
  if (!isAddress(raw)) {
    throw new AgentWalletError(
      "AGENT_WALLET_FACTORY_ADDRESS is not a valid address.",
      "NOT_CONFIGURED"
    );
  }
  return getAddress(raw);
}

export async function getAgentWalletForOrg(orgId: string): Promise<string | null> {
  const row = await prisma.agentWallet.findUnique({
    where: { orgId },
    select: { address: true },
  });
  return row?.address ?? null;
}

/**
 * Returns the Circle-managed wallet that signs spends for this vault,
 * creating and storing it if it doesn't exist yet. The agent address is an
 * implementation detail: callers never ask the user to supply it.
 */
export async function ensureAgentWalletForOrg(orgId: string): Promise<string> {
  const row = await prisma.agentWallet.findUnique({
    where: { orgId },
    select: { agentAddress: true },
  });
  if (!row) {
    throw new AgentWalletError(
      "This organization has no agent vault yet.",
      "NO_WALLET"
    );
  }
  if (row.agentAddress) return row.agentAddress;

  const created = await createWalletForAgent(orgId);
  await prisma.agentWallet.update({
    where: { orgId },
    data: {
      agentCircleWalletId: created.circleWalletId,
      agentAddress: created.arcAddress,
    },
  });
  return created.arcAddress;
}

export interface ProvisionAgentWalletResult {
  address: string;
  created: boolean;
  txHash?: string;
  explorerUrl?: string;
}

/**
 * Returns the org's agent vault, deploying one through the factory with the
 * org's own Circle wallet if it doesn't exist yet. The org wallet is the
 * caller, so it becomes the vault owner and pays the deployment gas.
 */
export async function provisionAgentWallet(input: {
  orgId: string;
  wallet: { circleWalletId: string; arcAddress: string };
}): Promise<ProvisionAgentWalletResult> {
  const existing = await getAgentWalletForOrg(input.orgId);
  let txHash: string | undefined;

  if (!existing) {
    const factoryAddress = getAgentWalletFactoryAddress();
    const factory = new Contract(factoryAddress, AGENT_WALLET_FACTORY_ABI, getProvider());

    let address = (await factory.walletOf(input.wallet.arcAddress)) as string;

    if (address === ZeroAddress) {
      txHash = await executeContractCall({
        walletId: input.wallet.circleWalletId,
        contractAddress: factoryAddress,
        callData: factoryInterface.encodeFunctionData("createAgentWallet"),
        idempotencyKey: `agent-provision:${input.orgId}:${randomUUID()}`,
        refId: "agent-provision",
      });
      address = (await factory.walletOf(input.wallet.arcAddress)) as string;
      if (address === ZeroAddress) {
        throw new AgentWalletError(
          "The factory transaction completed but no wallet was recorded for this organization.",
          "PROVIDER_ERROR"
        );
      }
    }

    await prisma.agentWallet.upsert({
      where: { orgId: input.orgId },
      create: { orgId: input.orgId, address, chain: getEnv().ARC_CHAIN },
      update: { address },
    });
  }

  // Every vault gets its own Circle-managed signer. This is what makes the
  // policy's agent address automatic — the user never sees or types it.
  await ensureAgentWalletForOrg(input.orgId);
  const row = await prisma.agentWallet.findUniqueOrThrow({ where: { orgId: input.orgId } });

  return {
    address: row.address,
    created: Boolean(txHash),
    txHash,
    explorerUrl: txHash ? explorerTxUrl(getAppNetwork(), txHash) : undefined,
  };
}

export interface AgentWalletState {
  address: string;
  token: string;
  owner: string;
  guardian: string;
  paused: boolean;
  /** USDC balance of the contract, decimal string. */
  balance: string;
  totalFunded: string;
  totalSpent: string;
  totalWithdrawn: string;
  trackedBalance: string;
}

export async function readAgentWalletState(address: string): Promise<AgentWalletState> {
  const contract = new Contract(address, AGENT_WALLET_ABI, getProvider());

  const [token, owner, guardian, paused, totalFunded, totalSpent, totalWithdrawn, tracked] =
    await Promise.all([
      contract.token() as Promise<string>,
      contract.owner() as Promise<string>,
      contract.guardian() as Promise<string>,
      contract.paused() as Promise<boolean>,
      contract.totalFunded() as Promise<bigint>,
      contract.totalSpent() as Promise<bigint>,
      contract.totalWithdrawn() as Promise<bigint>,
      contract.trackedBalance() as Promise<bigint>,
    ]);

  const usdc = new Contract(token, ERC20_ABI, getProvider());
  const balance = (await usdc.balanceOf(address)) as bigint;

  return {
    address,
    token: getAddress(token),
    owner: getAddress(owner),
    guardian: guardian === ZeroAddress ? ZeroAddress : getAddress(guardian),
    paused,
    balance: toDecimalString(balance),
    totalFunded: toDecimalString(totalFunded),
    totalSpent: toDecimalString(totalSpent),
    totalWithdrawn: toDecimalString(totalWithdrawn),
    trackedBalance: toDecimalString(tracked),
  };
}

// ── Circle contract execution ───────────────────────────────────────────

interface ExecuteCallInput {
  walletId: string;
  contractAddress: string;
  callData: string;
  idempotencyKey: string;
  refId: string;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Circle only accepts RFC-4122 UUIDs as idempotency keys; composite keys like
 * `agent-provision:<orgId>:<uuid>` are rejected as "API parameter invalid".
 * Derive a stable UUID from the composite key so retries keep the same key.
 */
export function toCircleIdempotencyKey(key: string): string {
  if (UUID_RE.test(key)) return key;
  const hex = createHash("sha256").update(key).digest("hex");
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

async function executeContractCall(input: ExecuteCallInput): Promise<string> {
  const client = getCircleClient();

  let txId: string;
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
      throw new AgentWalletError("Circle returned no transaction id.", "PROVIDER_ERROR");
    }
    txId = id;
  } catch (err) {
    if (err instanceof AgentWalletError) throw err;
    throw new AgentWalletError("Circle rejected the contract execution.", "PROVIDER_ERROR", err);
  }

  try {
    const res = await client.getTransaction({
      id: txId,
      waitForState: "COMPLETE",
      signal: AbortSignal.timeout(180_000),
    });
    const tx = res.data?.transaction;
    if (!tx?.txHash || tx.state !== "COMPLETE") {
      throw new AgentWalletError(
        `Contract execution did not complete (state ${tx?.state ?? "UNKNOWN"}).`,
        "PROVIDER_ERROR"
      );
    }
    return tx.txHash;
  } catch (err) {
    if (err instanceof AgentWalletError) throw err;
    throw new AgentWalletError(
      "Contract execution failed or timed out.",
      "PROVIDER_ERROR",
      err
    );
  }
}

// ── Funding ─────────────────────────────────────────────────────────────

export interface FundAgentWalletInput {
  orgId: string;
  wallet: { circleWalletId: string; arcAddress: string };
  agentWalletAddress: string;
  ledgerAccountId: string;
  /** Decimal USDC string. */
  amount: string;
  idempotencyKey: string;
}

export interface FundAgentWalletResult {
  amount: string;
  approveTxHash: string;
  fundTxHash: string;
  explorerUrl: string;
}

export async function fundAgentWallet(
  input: FundAgentWalletInput
): Promise<FundAgentWalletResult> {
  let amount: bigint;
  try {
    amount = toSmallestUnit(input.amount);
  } catch {
    throw new AgentWalletError(`"${input.amount}" is not a valid USDC amount.`, "INVALID_INPUT");
  }
  if (amount <= 0n) {
    throw new AgentWalletError("Amount must be greater than zero.", "INVALID_INPUT");
  }

  const bucket = await prisma.ledgerAccount.findFirst({
    where: { id: input.ledgerAccountId, orgId: input.orgId, archived: false },
  });
  if (!bucket) {
    throw new AgentWalletError("Bucket not found.", "INVALID_INPUT");
  }

  const ledgerBalance = await getBalance(bucket.id);
  if (ledgerBalance < amount) {
    throw new AgentWalletError(
      `Insufficient bucket balance: need ${toDecimalString(amount)} USDC, have ${toDecimalString(ledgerBalance)}.`,
      "INSUFFICIENT_LEDGER"
    );
  }

  const state = await readAgentWalletState(input.agentWalletAddress);

  try {
    const onchain = toSmallestUnit(await getUsdcBalance(input.wallet.circleWalletId));
    if (onchain < amount) {
      throw new AgentWalletError(
        `Insufficient on-chain USDC in the org wallet: need ${toDecimalString(amount)}, have ${toDecimalString(onchain)}.`,
        "INSUFFICIENT_ONCHAIN"
      );
    }
  } catch (err) {
    if (err instanceof AgentWalletError) throw err;
    // A failed balance read should not block the transfer; the approve call
    // will surface the real error if funds are missing.
  }

  const approveData = erc20Interface.encodeFunctionData("approve", [state.address, amount]);
  const approveTxHash = await executeContractCall({
    walletId: input.wallet.circleWalletId,
    contractAddress: state.token,
    callData: approveData,
    idempotencyKey: `${input.idempotencyKey}:approve`,
    refId: "agent-approve",
  });

  const bucketId = keccakId(bucket.id);
  const fundData = agentWalletInterface.encodeFunctionData("fund", [bucketId, amount]);
  const fundTxHash = await executeContractCall({
    walletId: input.wallet.circleWalletId,
    contractAddress: state.address,
    callData: fundData,
    idempotencyKey: `${input.idempotencyKey}:fund`,
    refId: "agent-fund",
  });

  try {
    await recordEntry({
      ledgerAccountId: bucket.id,
      amount,
      direction: "DEBIT",
      referenceType: "ADJUSTMENT",
      referenceId: `agent-fund:${fundTxHash}:${bucket.id}`,
    });
  } catch (err) {
    if (err instanceof InsufficientBalanceError) {
      console.error(
        `[agentWallet] CRITICAL: fund ${fundTxHash} succeeded but ledger debit failed for ${bucket.id}`,
        err
      );
      throw new AgentWalletError(
        "Funding succeeded on-chain but updating the bucket balance failed. Do not retry the same funding.",
        "LEDGER_FAILED",
        err
      );
    }
    throw err;
  }

  return {
    amount: toDecimalString(amount),
    approveTxHash,
    fundTxHash,
    explorerUrl: explorerTxUrl(getAppNetwork(), fundTxHash),
  };
}

// ── Owner withdrawal ────────────────────────────────────────────────────

export interface WithdrawFromAgentWalletInput {
  orgId: string;
  wallet: { circleWalletId: string; arcAddress: string };
  agentWalletAddress: string;
  /** Bucket credited once the withdrawal completes on-chain. */
  ledgerAccountId: string;
  /** Decimal USDC string. */
  amount: string;
  idempotencyKey: string;
}

export interface WithdrawFromAgentWalletResult {
  amount: string;
  ledgerAccountId: string;
  txHash: string;
  explorerUrl: string;
}

/**
 * Owner-only withdrawal back to the org's own Circle wallet. Mirrors funding:
 * the ledger bucket is credited ONLY after the on-chain `withdraw` reaches
 * COMPLETE, and the bucket id is hashed into the call so the contract's
 * `Withdrawn` event carries the same tag that `fund` used.
 */
export async function withdrawFromAgentWallet(
  input: WithdrawFromAgentWalletInput
): Promise<WithdrawFromAgentWalletResult> {
  let amount: bigint;
  try {
    amount = toSmallestUnit(input.amount);
  } catch {
    throw new AgentWalletError(`"${input.amount}" is not a valid USDC amount.`, "INVALID_INPUT");
  }
  if (amount <= 0n) {
    throw new AgentWalletError("Amount must be greater than zero.", "INVALID_INPUT");
  }

  const bucket = await prisma.ledgerAccount.findFirst({
    where: { id: input.ledgerAccountId, orgId: input.orgId, archived: false },
  });
  if (!bucket) {
    throw new AgentWalletError("Bucket not found.", "INVALID_INPUT");
  }

  const state = await requireVaultOwner(input.wallet, input.agentWalletAddress);

  // trackedBalance is what the vault's own accounting says belongs to funded
  // buckets. USDC sent directly to the contract bypasses `fund` and is left
  // out so a withdrawal always credits a bucket only for what it was debited.
  const withdrawable = toSmallestUnit(state.trackedBalance);
  if (amount > withdrawable) {
    throw new AgentWalletError(
      `Insufficient vault balance: need ${toDecimalString(amount)}, have ${toDecimalString(withdrawable)}.`,
      "INSUFFICIENT_ONCHAIN"
    );
  }

  const to = getAddress(input.wallet.arcAddress);
  const txHash = await executeContractCall({
    walletId: input.wallet.circleWalletId,
    contractAddress: state.address,
    callData: agentWalletInterface.encodeFunctionData("withdraw", [
      to,
      amount,
      keccakId(bucket.id),
    ]),
    idempotencyKey: `${input.idempotencyKey}:withdraw`,
    refId: "agent-withdraw",
  });

  try {
    await recordEntry({
      ledgerAccountId: bucket.id,
      amount,
      direction: "CREDIT",
      referenceType: "ADJUSTMENT",
      referenceId: `agent-withdraw:${txHash}:${bucket.id}`,
    });
  } catch (err) {
    console.error(
      `[agentWallet] CRITICAL: withdraw ${txHash} succeeded but ledger credit failed for ${bucket.id}`,
      err
    );
    throw new AgentWalletError(
      "Withdrawal succeeded on-chain but updating the bucket balance failed. Do not retry the same withdrawal.",
      "LEDGER_FAILED",
      err
    );
  }

  return {
    amount: toDecimalString(amount),
    ledgerAccountId: bucket.id,
    txHash,
    explorerUrl: explorerTxUrl(getAppNetwork(), txHash),
  };
}

// ── Emergency controls (guardian + pause) ───────────────────────────────

async function requireVaultOwner(
  wallet: { arcAddress: string },
  agentWalletAddress: string
): Promise<AgentWalletState> {
  const state = await readAgentWalletState(agentWalletAddress);
  if (state.owner.toLowerCase() !== wallet.arcAddress.toLowerCase()) {
    throw new AgentWalletError(
      `This organization's wallet (${wallet.arcAddress}) is not the owner of the agent wallet (${state.owner}).`,
      "NOT_OWNER"
    );
  }
  return state;
}

export interface AgentWalletControlResult {
  txHash: string;
  explorerUrl: string;
}

export interface SetAgentGuardianInput {
  wallet: { circleWalletId: string; arcAddress: string };
  agentWalletAddress: string;
  /** Checksummed address, or null to clear the guardian. */
  guardian: string | null;
  idempotencyKey: string;
}

export interface SetAgentGuardianResult extends AgentWalletControlResult {
  guardian: string | null;
}

/**
 * Owner-only. The guardian's sole power is `pause()` in an emergency; only the
 * owner can unpause, withdraw, or change policy.
 */
export async function setAgentGuardian(
  input: SetAgentGuardianInput
): Promise<SetAgentGuardianResult> {
  let guardian = ZeroAddress;
  if (input.guardian) {
    if (!isAddress(input.guardian)) {
      throw new AgentWalletError("Guardian is not a valid address.", "INVALID_INPUT");
    }
    guardian = getAddress(input.guardian);
  }

  const state = await requireVaultOwner(input.wallet, input.agentWalletAddress);
  if (guardian !== ZeroAddress && guardian.toLowerCase() === state.address.toLowerCase()) {
    throw new AgentWalletError("The vault cannot be its own guardian.", "INVALID_INPUT");
  }
  if (guardian === ZeroAddress && state.guardian === ZeroAddress) {
    throw new AgentWalletError("No guardian is set.", "INVALID_INPUT");
  }
  if (guardian !== ZeroAddress && state.guardian.toLowerCase() === guardian.toLowerCase()) {
    throw new AgentWalletError("That address is already the guardian.", "INVALID_INPUT");
  }

  const txHash = await executeContractCall({
    walletId: input.wallet.circleWalletId,
    contractAddress: state.address,
    callData: agentWalletInterface.encodeFunctionData("setGuardian", [guardian]),
    idempotencyKey: `${input.idempotencyKey}:guardian`,
    refId: "agent-guardian",
  });

  return {
    guardian: guardian === ZeroAddress ? null : guardian,
    txHash,
    explorerUrl: explorerTxUrl(getAppNetwork(), txHash),
  };
}

export interface SetAgentWalletPausedInput {
  wallet: { circleWalletId: string; arcAddress: string };
  agentWalletAddress: string;
  paused: boolean;
  idempotencyKey: string;
}

export interface SetAgentWalletPausedResult extends AgentWalletControlResult {
  paused: boolean;
}

/**
 * Pause blocks `pay` (agents) but never owner withdrawals. The org's Circle
 * wallet is the owner, so it can both pause and unpause; a guardian can only
 * pause, which is done directly against the contract.
 */
export async function setAgentWalletPaused(
  input: SetAgentWalletPausedInput
): Promise<SetAgentWalletPausedResult> {
  const state = await requireVaultOwner(input.wallet, input.agentWalletAddress);
  if (state.paused === input.paused) {
    throw new AgentWalletError(
      `The vault is already ${input.paused ? "paused" : "active"}.`,
      "INVALID_INPUT"
    );
  }

  const action = input.paused ? "pause" : "unpause";
  const txHash = await executeContractCall({
    walletId: input.wallet.circleWalletId,
    contractAddress: state.address,
    callData: agentWalletInterface.encodeFunctionData(action),
    idempotencyKey: `${input.idempotencyKey}:${action}`,
    refId: input.paused ? "agent-pause" : "agent-unpause",
  });

  return {
    paused: input.paused,
    txHash,
    explorerUrl: explorerTxUrl(getAppNetwork(), txHash),
  };
}

// ── Agent spend ─────────────────────────────────────────────────────────

export interface PayFromAgentWalletInput {
  orgId: string;
  to: string;
  /** Decimal USDC string. */
  amount: string;
  /** Free-form off-chain reference hashed into the indexed event field. */
  ref?: string;
  idempotencyKey: string;
}

export interface PayFromAgentWalletResult {
  txHash: string;
  explorerUrl: string;
  amount: string;
  to: string;
}

function toPayRef(ref: string | undefined, fallback: string): string {
  const value = ref?.trim();
  if (value && /^0x[0-9a-fA-F]{64}$/.test(value)) return value;
  return keccak256(toUtf8Bytes(value || fallback));
}

/**
 * Signs a `pay(to, amount, ref)` call with the vault's Circle-managed agent
 * wallet. Policy enforcement stays on-chain — the preflight below only turns
 * a predictable revert into a readable error; it is not the security boundary.
 */
export async function payFromAgentWallet(
  input: PayFromAgentWalletInput
): Promise<PayFromAgentWalletResult> {
  if (!isAddress(input.to)) {
    throw new AgentWalletError("Recipient is not a valid address.", "INVALID_INPUT");
  }
  const to = getAddress(input.to);

  let amount: bigint;
  try {
    amount = toSmallestUnit(input.amount);
  } catch {
    throw new AgentWalletError(`"${input.amount}" is not a valid USDC amount.`, "INVALID_INPUT");
  }
  if (amount <= 0n) {
    throw new AgentWalletError("Amount must be greater than zero.", "INVALID_INPUT");
  }

  let row = await prisma.agentWallet.findUnique({
    where: { orgId: input.orgId },
    select: {
      address: true,
      agentAddress: true,
      agentCircleWalletId: true,
    },
  });
  if (!row) {
    throw new AgentWalletError("This organization has no agent wallet yet.", "NO_WALLET");
  }
  if (!row.agentAddress || !row.agentCircleWalletId) {
    await ensureAgentWalletForOrg(input.orgId);
    row = await prisma.agentWallet.findUniqueOrThrow({
      where: { orgId: input.orgId },
      select: {
        address: true,
        agentAddress: true,
        agentCircleWalletId: true,
      },
    });
    if (!row.agentAddress || !row.agentCircleWalletId) {
      throw new AgentWalletError(
        "Could not set up the agent's signing wallet.",
        "PROVIDER_ERROR"
      );
    }
  }
  if (to.toLowerCase() === row.address.toLowerCase()) {
    throw new AgentWalletError("Recipient cannot be the vault itself.", "INVALID_INPUT");
  }

  const contract = new Contract(row.address, AGENT_WALLET_ABI, getProvider());

  let allowance: bigint;
  let agentActive: boolean;
  let restrictRecipients: boolean;
  let expiresAt: bigint;
  let recipientAllowed: boolean;
  try {
    const [allowanceRaw, agentInfo, recipientAllowedRaw] = await Promise.all([
      contract.remainingAllowance(row.agentAddress) as Promise<bigint>,
      contract.agents(row.agentAddress) as Promise<unknown>,
      contract.isAllowedRecipient(row.agentAddress, to) as Promise<boolean>,
    ]);
    const info = agentInfo as [boolean, boolean, bigint, bigint];
    allowance = allowanceRaw;
    agentActive = info[0];
    restrictRecipients = info[1];
    expiresAt = info[2];
    recipientAllowed = recipientAllowedRaw;
  } catch (err) {
    throw new AgentWalletError(
      "Could not read the agent policy from Arc.",
      "PROVIDER_ERROR",
      err
    );
  }

  if (!agentActive) {
    throw new AgentWalletError("This agent is not active.", "AGENT_BLOCKED");
  }
  if (expiresAt !== 0n && BigInt(Math.floor(Date.now() / 1000)) >= expiresAt) {
    throw new AgentWalletError("This agent's policy has expired.", "AGENT_BLOCKED");
  }
  if (restrictRecipients && !recipientAllowed) {
    throw new AgentWalletError(
      "Recipient is not on this agent's allowlist.",
      "INVALID_INPUT"
    );
  }
  if (allowance < amount) {
    throw new AgentWalletError(
      `The agent can spend at most ${toDecimalString(allowance)} USDC right now.`,
      allowance === 0n ? "AGENT_BLOCKED" : "LIMIT_EXCEEDED"
    );
  }

  const ref = toPayRef(input.ref, input.idempotencyKey);
  const txHash = await executeContractCall({
    walletId: row.agentCircleWalletId,
    contractAddress: row.address,
    callData: agentWalletInterface.encodeFunctionData("pay", [to, amount, ref]),
    idempotencyKey: `${input.idempotencyKey}:pay`,
    refId: "agent-pay",
  });

  return {
    txHash,
    explorerUrl: explorerTxUrl(getAppNetwork(), txHash),
    amount: toDecimalString(amount),
    to,
  };
}

export interface AgentSpendWindowState {
  period: number;
  limit: string;
  spent: string;
  resetsAt: number;
}

export interface AgentSpendState {
  vault: {
    address: string;
    token: string;
    owner: string;
    guardian: string | null;
    paused: boolean;
    balance: string;
    trackedBalance: string;
  };
  agent: {
    address: string;
    active: boolean;
    restrictRecipients: boolean;
    /** Unix seconds, or null when the policy never expires. */
    expiresAt: number | null;
    expired: boolean;
    perTxLimit: string;
    /** Largest single pay allowed right now (ignores the recipient allowlist). */
    remainingAllowance: string;
    instructions: string;
    instructionsVersion: number;
    windows: AgentSpendWindowState[];
  };
}

/**
 * Agent-authenticated read model: everything a runtime needs to decide
 * whether it can pay right now. `remainingAllowance` is computed by the
 * contract and already accounts for pause state, active flag, expiry,
 * vault balance, per-tx cap, and every spending window.
 */
export async function getAgentSpendState(orgId: string): Promise<AgentSpendState> {
  let row = await prisma.agentWallet.findUnique({
    where: { orgId },
    select: { address: true, agentAddress: true },
  });
  if (!row) {
    throw new AgentWalletError("This organization has no agent wallet yet.", "NO_WALLET");
  }
  if (!row.agentAddress) {
    await ensureAgentWalletForOrg(orgId);
    row = await prisma.agentWallet.findUniqueOrThrow({
      where: { orgId },
      select: { address: true, agentAddress: true },
    });
  }
  if (!row.agentAddress) {
    throw new AgentWalletError("Could not set up the agent's signing wallet.", "PROVIDER_ERROR");
  }

  const agentAddress = row.agentAddress;
  const contract = new Contract(row.address, AGENT_WALLET_ABI, getProvider());

  let state: AgentWalletState;
  let agentInfo: [boolean, boolean, bigint, bigint];
  let remainingRaw: bigint;
  let instructions: string;
  let instructionsVersionRaw: bigint;
  let windowsRaw: Array<[bigint, bigint, bigint, bigint]>;
  try {
    const [stateRes, infoRes, remainingRes, instructionsRes, versionRes, windowsRes] =
      await Promise.all([
        readAgentWalletState(row.address),
        contract.agents(agentAddress),
        contract.remainingAllowance(agentAddress) as Promise<bigint>,
        contract.instructions(agentAddress) as Promise<string>,
        contract.instructionsVersion(agentAddress) as Promise<bigint>,
        contract.windowStatus(agentAddress) as Promise<
          Array<[bigint, bigint, bigint, bigint]>
        >,
      ]);
    state = stateRes;
    agentInfo = infoRes as [boolean, boolean, bigint, bigint];
    remainingRaw = remainingRes;
    instructions = instructionsRes;
    instructionsVersionRaw = versionRes;
    windowsRaw = windowsRes;
  } catch (err) {
    throw new AgentWalletError(
      "Could not read the agent policy from Arc.",
      "PROVIDER_ERROR",
      err
    );
  }

  const [active, restrictRecipients, expiresAtRaw, perTxLimitRaw] = agentInfo;
  const now = BigInt(Math.floor(Date.now() / 1000));

  return {
    vault: {
      address: state.address,
      token: state.token,
      owner: state.owner,
      guardian: state.guardian === ZeroAddress ? null : state.guardian,
      paused: state.paused,
      balance: state.balance,
      trackedBalance: state.trackedBalance,
    },
    agent: {
      address: agentAddress,
      active,
      restrictRecipients,
      expiresAt: expiresAtRaw === 0n ? null : Number(expiresAtRaw),
      expired: expiresAtRaw !== 0n && now >= expiresAtRaw,
      perTxLimit: toDecimalString(perTxLimitRaw),
      remainingAllowance: toDecimalString(remainingRaw),
      instructions,
      instructionsVersion: Number(instructionsVersionRaw),
      windows: windowsRaw.map((w) => ({
        period: Number(w[0]),
        limit: toDecimalString(w[1]),
        spent: toDecimalString(w[2]),
        resetsAt: Number(w[3]),
      })),
    },
  };
}

// ── Policy ──────────────────────────────────────────────────────────────

export interface AgentPolicyInput {
  /** Decimal USDC string. */
  perTxLimit: string;
  /** 1-4 windows; period in seconds (>= 60). */
  windows: { period: number; limit: string }[];
  /** Unix seconds; 0 or null = never expires. */
  expiresAt?: number | null;
  restrictRecipients: boolean;
  instructions?: string;
  allowedRecipients?: string[];
  /** Omit to leave unchanged; setPolicy always activates the agent. */
  active?: boolean;
}

export interface SetAgentPolicyInput {
  wallet: { circleWalletId: string; arcAddress: string };
  agentWalletAddress: string;
  /** Circle-managed signer address for this vault; never user-supplied. */
  agentAddress: string;
  policy: AgentPolicyInput;
  idempotencyKey: string;
}

export interface SetAgentPolicyResult {
  txHashes: string[];
  explorerUrls: string[];
}

export async function setAgentPolicy(
  input: SetAgentPolicyInput
): Promise<SetAgentPolicyResult> {
  const { policy } = input;

  if (!isAddress(input.agentAddress)) {
    throw new AgentWalletError("Agent address is not a valid address.", "INVALID_INPUT");
  }
  const agent = getAddress(input.agentAddress);

  const state = await readAgentWalletState(input.agentWalletAddress);
  if (state.owner.toLowerCase() !== input.wallet.arcAddress.toLowerCase()) {
    throw new AgentWalletError(
      `This organization's wallet (${input.wallet.arcAddress}) is not the owner of the agent wallet (${state.owner}).`,
      "NOT_OWNER"
    );
  }
  if (agent === state.address || agent === ZeroAddress) {
    throw new AgentWalletError("Invalid agent address.", "INVALID_INPUT");
  }

  let perTxLimit: bigint;
  try {
    perTxLimit = toSmallestUnit(policy.perTxLimit);
  } catch {
    throw new AgentWalletError("Per-transaction limit is not a valid USDC amount.", "INVALID_INPUT");
  }
  if (perTxLimit <= 0n) {
    throw new AgentWalletError("Per-transaction limit must be greater than zero.", "INVALID_INPUT");
  }

  if (!Array.isArray(policy.windows) || policy.windows.length < 1 || policy.windows.length > 4) {
    throw new AgentWalletError("Provide between 1 and 4 spending windows.", "INVALID_INPUT");
  }
  const windows = policy.windows.map((w) => {
    if (!Number.isInteger(w.period) || w.period < 60) {
      throw new AgentWalletError("Each window period must be at least 60 seconds.", "INVALID_INPUT");
    }
    let limit: bigint;
    try {
      limit = toSmallestUnit(w.limit);
    } catch {
      throw new AgentWalletError("A window limit is not a valid USDC amount.", "INVALID_INPUT");
    }
    if (limit <= 0n) {
      throw new AgentWalletError("Window limits must be greater than zero.", "INVALID_INPUT");
    }
    return { period: w.period, limit };
  });

  const expiresAt = policy.expiresAt ?? 0;
  if (!Number.isInteger(expiresAt) || expiresAt < 0) {
    throw new AgentWalletError("Expiry must be a Unix timestamp in seconds.", "INVALID_INPUT");
  }
  if (expiresAt !== 0 && expiresAt <= Math.floor(Date.now() / 1000)) {
    throw new AgentWalletError("Expiry must be in the future.", "INVALID_INPUT");
  }

  if (policy.instructions && Buffer.byteLength(policy.instructions, "utf8") > 1024) {
    throw new AgentWalletError("Instructions must be 1024 bytes or fewer.", "INVALID_INPUT");
  }

  const recipients = (policy.allowedRecipients ?? []).map((r) => {
    if (!isAddress(r)) {
      throw new AgentWalletError(`Invalid recipient address: ${r}`, "INVALID_INPUT");
    }
    return getAddress(r);
  });

  const calls: { contractAddress: string; callData: string }[] = [
    {
      contractAddress: state.address,
      callData: agentWalletInterface.encodeFunctionData("setPolicy", [
        agent,
        expiresAt,
        perTxLimit,
        policy.restrictRecipients,
        windows,
      ]),
    },
  ];

  if (policy.instructions !== undefined) {
    calls.push({
      contractAddress: state.address,
      callData: agentWalletInterface.encodeFunctionData("setInstructions", [
        agent,
        policy.instructions,
      ]),
    });
  }

  if (recipients.length > 0) {
    calls.push({
      contractAddress: state.address,
      callData: agentWalletInterface.encodeFunctionData("setAllowedRecipients", [
        agent,
        recipients,
        true,
      ]),
    });
  }

  if (policy.active === false) {
    calls.push({
      contractAddress: state.address,
      callData: agentWalletInterface.encodeFunctionData("setAgentActive", [agent, false]),
    });
  }

  const txHashes: string[] = [];
  for (const [index, call] of calls.entries()) {
    txHashes.push(
      await executeContractCall({
        walletId: input.wallet.circleWalletId,
        contractAddress: call.contractAddress,
        callData: call.callData,
        idempotencyKey: `${input.idempotencyKey}:${index}`,
        refId: "agent-policy",
      })
    );
  }

  return {
    txHashes,
    explorerUrls: txHashes.map((hash) => explorerTxUrl(getAppNetwork(), hash)),
  };
}
