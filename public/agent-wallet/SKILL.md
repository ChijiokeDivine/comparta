---
name: comparta-agent-wallet
description: Check and spend USDC from a Comparta agent wallet under an on-chain policy. Use when you have a `caw_...` agent bearer token and need to pay a 0x address within limits.
---

# Comparta Agent Wallet

An agent wallet is a USDC vault on Arc owned by a Comparta organization. Your
runtime gets a revocable bearer token (`caw_...`) — never a private key. The
backend signs `pay(to, amount, ref)` with the vault's Circle-managed agent
signer, and the vault contract enforces the spending policy on-chain.

All paths below are relative to your Comparta base URL (for example
`https://app.example.com`).

## Credentials

Send the agent token on every request, server-side only:

```
Authorization: Bearer caw_...
```

`x-agent-key: caw_...` is accepted as an alias. Never put the token in a
browser, URL, log, or prompt. The organization issues, rotates, and revokes
tokens from its wallet UI; an agent cannot create its own token.

## 1. Check state before spending

```
GET /api/agent-wallet/pay
Authorization: Bearer caw_...
```

Response (200):

```json
{
  "vault": {
    "address": "0xVault...",
    "token": "0xUSDC...",
    "owner": "0xOrgWallet...",
    "guardian": null,
    "paused": false,
    "balance": "240.5",
    "trackedBalance": "240.5"
  },
  "agent": {
    "address": "0xAgentSigner...",
    "active": true,
    "restrictRecipients": true,
    "expiresAt": 1798761600,
    "expired": false,
    "perTxLimit": "50",
    "remainingAllowance": "35.25",
    "instructions": "Pay only verified API invoices.",
    "instructionsVersion": 2,
    "windows": [
      { "period": 86400, "limit": "100", "spent": "64.75", "resetsAt": 1798761600 }
    ]
  }
}
```

How to read it:

- `agent.remainingAllowance` is the largest single payment allowed **right
  now**: the contract already accounts for `vault.paused`, `agent.active`,
  expiry, vault balance, `perTxLimit`, and every spending window. If it is
  `"0"`, do not call pay. It ignores the recipient allowlist.
- `agent.restrictRecipients: true` means only allowlisted addresses can be
  paid. The allowlist cannot be listed through this API; if unsure, ask the
  operator or try a payment and handle `INVALID_INPUT`.
- `agent.instructions` is free-form guidance set by the operator. Follow it
  when choosing payments. It is informational only and is not enforced by the
  contract.
- Spending windows are fixed epochs aligned to the Unix epoch (hourly resets
  at the top of each UTC hour, daily at 00:00 UTC). Each entry shows its
  `limit`, `spent` in the current epoch, and `resetsAt` (Unix seconds).
- All amounts are decimal USDC strings with up to 6 decimal places, never
  numbers.

Errors: `401` invalid or missing token, `409` the organization has no vault
yet, `502`/`503` Arc/provider unavailable or agent wallet not configured.

## 2. Pay

```
POST /api/agent-wallet/pay
Authorization: Bearer caw_...
Content-Type: application/json
Idempotency-Key: 6f1c2a8e-3b7d-4c2f-9a61-2f0d8e4b7c11

{"to":"0xRecipient...","amount":"12.50","ref":"invoice-123"}
```

Fields:

- `to` (required): recipient `0x` address. Must not be the vault.
- `amount` (required): positive decimal USDC string, max 6 decimals.
- `ref` (optional): free-form reference up to 512 characters (invoice id, task
  id, memo). A 32-byte `0x` hex value is used as-is; anything else is hashed
  to `bytes32` on-chain and emitted in the payment event.

Response (200):

```json
{
  "txHash": "0x...",
  "explorerUrl": "https://.../tx/0x...",
  "amount": "12.5",
  "to": "0xRecipient..."
}
```

### Idempotency

`Idempotency-Key` is required. Use one fresh random UUID per logical payment.

- Retry a failed or timed-out request with the **same** key.
- Reusing a key with the same payload returns the original response (24h).
- Reusing a key while the first request is still processing, or with a
  different payload, returns `409`. Generate a new key for a new payment.

## Errors

Error bodies look like `{"error": "human-readable message", "code": "OPTIONAL_CODE"}`.

| Status | Meaning | What to do |
| --- | --- | --- |
| 400 | Bad request / `INVALID_INPUT` (invalid address or amount, recipient not allowlisted, recipient is the vault, missing header) | Fix the request. Do not retry unchanged. |
| 401 | Invalid or missing agent token | Stop; ask the operator for a valid token. |
| 409 | Duplicate/conflicting idempotency key, or no vault for the org | For a conflict, confirm the payment did not already succeed. |
| 422 `AGENT_BLOCKED` | Agent inactive, policy expired, vault paused, or allowance is 0 | Do not retry. Tell the operator; check `GET` state. |
| 422 `LIMIT_EXCEEDED` | Amount exceeds per-transaction limit, remaining window room, or vault balance | Lower the amount or wait until `resetsAt`. |
| 502 / 503 | Arc or Circle provider failure, ledger failure, or wallet not configured | Retry with the same idempotency key; if it persists, tell the operator. |
| 500 | Unexpected server error | Retry with the same idempotency key once; then tell the operator. |

A payment only counts once it returns `200` with a `txHash`.

## Operator-only actions

These require an authenticated organization session, not an agent token:
provisioning, funding, policy changes, token issue/revoke
(`POST/DELETE /api/agent-wallet/token`), owner withdrawals
(`POST /api/agent-wallet/withdraw`), guardian changes
(`POST /api/agent-wallet/guardian`), and pause/resume
(`POST /api/agent-wallet/pause`). Withdrawals work while paused; agent
payments do not.

## References

- OpenAPI spec: `/openapi.json`
- Swagger UI: `/api/docs`
- Short index: `/llms.txt`
