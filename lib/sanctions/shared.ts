// lib/sanctions/shared.ts
//
// Client-safe constants for sanctions-screening failures. Kept separate from
// the server-only oracle caller so UI components can recognise the error code
// returned by the transfer APIs without bundling any RPC/contract code.

export type SanctionsBlockCode = "SANCTIONED" | "SCREENING_UNAVAILABLE";

export const SANCTIONS_ERROR_CODES: readonly SanctionsBlockCode[] = [
  "SANCTIONED",
  "SCREENING_UNAVAILABLE",
];

export function isSanctionsErrorCode(
  code: unknown
): code is SanctionsBlockCode {
  return (
    typeof code === "string" &&
    (SANCTIONS_ERROR_CODES as readonly string[]).includes(code)
  );
}

export const SANCTIONS_MESSAGES: Record<
  SanctionsBlockCode,
  { title: string; message: string }
> = {
  SANCTIONED: {
    title: "Transfer blocked",
    message:
      "This wallet address is flagged by sanctions screening and can't receive funds from Comparta.",
  },
  SCREENING_UNAVAILABLE: {
    title: "Couldn't screen recipient",
    message:
      "We couldn't complete sanctions screening for this address right now. Please try again shortly.",
  },
};
