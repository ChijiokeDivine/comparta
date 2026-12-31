// lib/sanctions/screen.ts
//
// On-chain sanctions screening via the Chainalysis sanctions oracle's
// `isSanctioned(address)` view function. Every outbound wallet send calls
// assertAddressNotSanctioned() before touching Circle or the ledger.
//
// Configuration:
//   SANCTIONS_CONTRACT_ADDRESS  override the oracle address (defaults to the
//                               mainnet Chainalysis oracle below)
//   SANCTIONS_RPC_URL           override the JSON-RPC endpoint used for the
//                               eth_call (defaults to ETH_MAINNET_RPC / public)
//   SANCTIONS_FAIL_CLOSED       "true" -> block the transfer if the oracle is
//                               unreachable. Default is fail-open (log + allow)
//                               so a flaky RPC cannot take down all payments.
//
// The ABI lives in sanctions.json alongside this file.

import { Interface, getAddress } from "ethers";
import { getChainRpcUrl, type EnvLike } from "@/lib/config/network";
import sanctionsAbi from "./sanctions.json";
import {
  SANCTIONS_MESSAGES,
  type SanctionsBlockCode,
} from "./shared";

export const DEFAULT_SANCTIONS_CONTRACT_ADDRESS =
  "0x40C57923924B5c5c5455c48D93317139ADDaC8fb";

const SANCTIONS_INTERFACE = new Interface(sanctionsAbi);
const RPC_TIMEOUT_MS = 8_000;

export interface SanctionsConfig {
  contractAddress: string;
  rpcUrl: string;
  failClosed: boolean;
}

function parseBoolean(value: string | undefined): boolean {
  const normalized = (value ?? "").trim().toLowerCase();
  return normalized === "true" || normalized === "1" || normalized === "yes";
}

export function resolveSanctionsConfig(
  env: EnvLike = process.env
): SanctionsConfig {
  const contractAddress =
    env.SANCTIONS_CONTRACT_ADDRESS?.trim() ||
    DEFAULT_SANCTIONS_CONTRACT_ADDRESS;
  const rpcUrl =
    env.SANCTIONS_RPC_URL?.trim() ||
    getChainRpcUrl("ETH_MAINNET", env) ||
    "https://ethereum-rpc.publicnode.com";
  return {
    contractAddress,
    rpcUrl,
    failClosed: parseBoolean(env.SANCTIONS_FAIL_CLOSED),
  };
}

export type SanctionsScreeningResult =
  | { status: "CLEAR"; address: string }
  | { status: "SANCTIONED"; address: string }
  | { status: "UNAVAILABLE"; address: string; error: string }
  | { status: "UNSUPPORTED"; address: string };

/** Thrown by assertAddressNotSanctioned() when a transfer must be blocked. */
export class SanctionsScreeningError extends Error {
  constructor(
    public readonly code: SanctionsBlockCode,
    message: string = SANCTIONS_MESSAGES[code].message
  ) {
    super(message);
    this.name = "SanctionsScreeningError";
  }
}

function normalizeEvmAddress(address: string): string | null {
  try {
    return getAddress(address.trim());
  } catch {
    // Not an EVM address (e.g. a Solana address) or malformed input. The
    // oracle only accepts EVM addresses; leave format validation to the
    // existing send path instead of misreporting it as an oracle failure.
    return null;
  }
}

async function callIsSanctioned(
  address: string,
  config: SanctionsConfig
): Promise<boolean> {
  const data = SANCTIONS_INTERFACE.encodeFunctionData("isSanctioned", [
    address,
  ]);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RPC_TIMEOUT_MS);
  try {
    const response = await fetch(config.rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "eth_call",
        params: [
          { to: config.contractAddress, data },
          "latest",
        ],
      }),
      signal: controller.signal,
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error(`Sanctions RPC returned HTTP ${response.status}`);
    }

    const payload = (await response.json()) as {
      result?: string;
      error?: { message?: string };
    };
    if (payload.error) {
      throw new Error(
        payload.error.message ?? "Sanctions RPC returned an error"
      );
    }
    if (typeof payload.result !== "string" || payload.result === "0x") {
      throw new Error("Sanctions oracle returned an empty result");
    }

    const [sanctioned] = SANCTIONS_INTERFACE.decodeFunctionResult(
      "isSanctioned",
      payload.result
    );
    return Boolean(sanctioned);
  } finally {
    clearTimeout(timer);
  }
}

/** Query the sanctions oracle for one address without throwing. */
export async function screenAddress(
  address: string,
  config: SanctionsConfig = resolveSanctionsConfig()
): Promise<SanctionsScreeningResult> {
  const normalized = normalizeEvmAddress(address);
  if (!normalized) {
    return { status: "UNSUPPORTED", address };
  }

  try {
    const sanctioned = await callIsSanctioned(
      normalized,
      config
    );
    return {
      status: sanctioned ? "SANCTIONED" : "CLEAR",
      address: normalized,
    };
  } catch (err) {
    return {
      status: "UNAVAILABLE",
      address: normalized,
      error: err instanceof Error ? err.message : "Sanctions oracle unreachable",
    };
  }
}

/**
 * Throw SanctionsScreeningError("SANCTIONED") on an oracle hit, or
 * ("SCREENING_UNAVAILABLE") when the oracle is unreachable and fail-closed is
 * enabled. Returns normally when the address is clear (or screening isn't
 * applicable / the oracle is unreachable in fail-open mode).
 */
export async function assertAddressNotSanctioned(
  address: string,
  config: SanctionsConfig = resolveSanctionsConfig()
): Promise<void> {
  const result = await screenAddress(address, config);

  if (result.status === "SANCTIONED") {
    throw new SanctionsScreeningError(
      "SANCTIONED",
      SANCTIONS_MESSAGES.SANCTIONED.message
    );
  }

  if (result.status === "UNAVAILABLE") {
    if (config.failClosed) {
      console.error(
        `[sanctions] Oracle unreachable for ${result.address}; blocking transfer (SANCTIONS_FAIL_CLOSED=true): ${result.error}`
      );
      throw new SanctionsScreeningError(
        "SCREENING_UNAVAILABLE",
        SANCTIONS_MESSAGES.SCREENING_UNAVAILABLE.message
      );
    }
    console.warn(
      `[sanctions] Oracle unreachable for ${result.address}; allowing transfer (fail-open): ${result.error}`
    );
  }
}
