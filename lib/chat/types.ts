// lib/chat/types.ts
//
// Shared wire types between the chat API route, the MCP tool layer, and the
// wallet chat UI. Kept framework-free so both server and client can import it.

export interface ChartSeries {
  name: string;
  values: number[];
}

export interface ChartSpec {
  type: "bar" | "line";
  title: string;
  labels: string[];
  series: ChartSeries[];
  valuePrefix?: string;
  valueSuffix?: string;
}

export interface TransferRow {
  id: string;
  direction: "IN" | "OUT";
  status: string;
  amount: string;
  counterpartyAddress: string;
  chain: string;
  txHash: string | null;
  memo: string | null;
  referenceType: string | null;
  referenceId: string | null;
  createdAt: string;
  confirmedAt: string | null;
  explorerUrl: string | null;
}

export type ChatBlock =
  | {
      kind: "transfer";
      amount: string;
      to: string;
      txHash: string | null;
      explorerUrl: string | null;
      chain: string;
      memo: string | null;
      createdAt: string;
      link: string;
    }
  | {
      kind: "bank_transfer";
      amount: string;
      fiatAmount: string | null;
      rate: string | null;
      bankName: string | null;
      accountName: string | null;
      accountNumberMasked: string | null;
      status: string;
      orderId: string;
      link: string;
    }
  | {
      kind: "invoice";
      id: string;
      recipientIdentifier: string;
      recipientEmail: string | null;
      total: string;
      currency: string;
      status: string;
      dueDate: string;
      description: string | null;
      link: string;
      publicUrl: string | null;
    }
  | {
      kind: "payment_link";
      id: string;
      slug: string;
      url: string;
      type: string;
      amount: string | null;
      description: string | null;
      status: string;
      link: string;
    }
  | {
      kind: "transfer_history";
      transactions: TransferRow[];
      count: number;
      totalIn: string;
      totalOut: string;
      link: string;
    }
  | {
      kind: "wallet";
      total: string;
      buckets: { id: string; name: string; balance: string }[];
      link: string;
    }
  | {
      kind: "contacts";
      contacts: {
        id: string;
        displayName: string;
        identifier: string;
        identifierType: string;
        lastPaidAt: string | null;
      }[];
      link: string;
    }
  | {
      kind: "invoice_list";
      invoices: {
        id: string;
        recipientIdentifier: string;
        total: string;
        currency: string;
        status: string;
        dueDate: string;
        createdAt: string;
      }[];
      link: string;
    }
  | {
      kind: "payment_link_list";
      links: {
        id: string;
        slug: string;
        type: string;
        amount: string | null;
        description: string | null;
        status: string;
        useCount: number;
        collected: string;
        url: string;
      }[];
      link: string;
    }
  | {
      kind: "bank_accounts";
      accounts: {
        id: string;
        bankName: string;
        accountName: string;
        accountNumberMasked: string;
      }[];
      link: string;
    }
  | {
      kind: "error";
      title: string;
      message: string;
    };

export interface ChatPendingAction {
  tool: string;
  args: Record<string, unknown>;
  summary: string;
}

export interface ChatMessageDTO {
  id: string;
  role: "user" | "assistant";
  content: string;
  ts: string;
  blocks?: ChatBlock[];
  chart?: ChartSpec;
  pending?: ChatPendingAction[];
  confirmationId?: string;
  /** Signed, short-lived proof of exactly what was previewed. */
  confirmationToken?: string;
}

export interface ChatResponse {
  message: ChatMessageDTO;
  error?: string;
}
