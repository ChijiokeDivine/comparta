# Comparta money MCP server

A small, authenticated [Model Context Protocol](https://modelcontextprotocol.io) server that exposes Comparta's wallet operations as tools. It is the tool layer behind the wallet chat (`/wallet/chat`), and can also be used over HTTP.

## Where it lives

| Piece | File |
| --- | --- |
| Tool definitions + service wiring | `lib/mcp/tools.ts` |
| JSON-RPC 2.0 server (`initialize`, `tools/list`, `tools/call`) | `lib/mcp/server.ts` |
| HTTP endpoint | `POST /api/mcp` |
| Chat planner (Groq) | `lib/chat/agent.ts` |
| Chat API (plan → confirm → execute) | `POST /api/chat` |
| Chat UI | `app/(app)/wallet/chat` |

## Safety model

- Every tool runs in-process against the existing services (`sendPayment`, `createInvoice`, `sendInvoice`, `createPaymentLink`, `createOfframpOrder`, …). There is no second money path.
- Tools are marked `read` or `write`. **Write tools never run during planning.** The plan phase returns the exact write actions plus a short-lived HMAC-signed confirmation token (`lib/chat/confirmation.ts`). The execute phase verifies that token and runs only the previewed actions.
- Money tools receive a deterministic idempotency key derived from the confirmation id + action index, and the whole confirmation is reserved in the `IdempotencyKey` table, so a double-click or network retry cannot double-pay or double-create.
- Wallet addresses and 10-digit account numbers are replaced with opaque tokens before any message is sent to the LLM, then restored in tool arguments/confirmation summaries on the server. The model never sees the raw values.

## Tools

Read:

- `get_wallet_overview` – bucket balances and total.
- `list_contacts` – saved contacts.
- `list_invoices` / `get_invoice` – invoice list and detail.
- `list_payment_links` / `get_payment_link` – links with usage.
- `list_bank_accounts` – saved Nigerian beneficiaries.
- `get_transfer_history` – detailed transfer rows (status, hash, memo, timestamps).
- `get_transfer_stats` – chart-ready aggregates and time series.

Write (always confirmed in chat):

- `send_money` – USDC to a contact, `@username`, or `0x` address.
- `send_to_bank` – USDC cash-out to a 10-digit Nigerian bank account.
- `create_invoice` – draft or create-and-send.
- `send_invoice`, `void_invoice`.
- `create_payment_link`, `pause_payment_link`, `resume_payment_link`.

## HTTP usage

The endpoint speaks JSON-RPC 2.0 and is scoped to the signed-in user's organisation. It authenticates with the same NextAuth session as the app (cookie), so it is intended for browser-based or same-origin MCP clients rather than anonymous third parties.

```bash
curl -s http://localhost:3000/api/mcp \
  -H "Content-Type: application/json" \
  -H "Cookie: <next-auth session cookie>" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

`GET /api/mcp` returns server metadata (name, version, tool count) without touching any data.

Tool results include a human-readable `content[0].text` summary and a `structuredContent` payload matching the chat result cards.
