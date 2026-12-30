// lib/notifications/email-layout.ts
//
// Shared, client-safe HTML email primitives. Every outgoing Comparta email
// (campaigns, OTPs, invoices, payment receipts) renders through this layout
// so branding, spacing and typography stay consistent. All styles are inline
// and table-based for Gmail/Outlook compatibility.

export const BRAND_LOGO_URL = "https://www.comparta.xyz/logo.png";
export const BRAND_HOME_URL = "https://www.comparta.xyz";

export const EMAIL_FONT_STACK =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
export const EMAIL_MONO_STACK =
  "'SF Mono',Menlo,Consolas,'Liberation Mono',monospace";

export const EMAIL_COLORS = {
  background: "#f2f2f7",
  surface: "#ffffff",
  dividers: "#eeeeee",
  heading: "#0B1E3F",
  body: "#52617A",
  muted: "#7C8CA6",
  accent: "#2A5CE6",
  inset: "#F7F8FB",
  insetBorder: "#EEF1F6",
} as const;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeTextWithBreaks(value: string): string {
  return escapeHtml(value.replace(/\r\n?/g, "\n")).replace(/\n/g, "<br />");
}

export function emailHeading(text: string): string {
  return `<h1 class="email-heading" style="margin:0 0 24px;font-family:${EMAIL_FONT_STACK};font-size:24px;font-weight:600;line-height:1.25;letter-spacing:-0.02em;color:${EMAIL_COLORS.heading};">${escapeHtml(text)}</h1>`;
}

type ParagraphTone = "body" | "muted" | "signoff";

export function emailParagraph(
  text: string,
  tone: ParagraphTone = "body"
): string {
  const style =
    tone === "signoff"
      ? `margin:24px 0 0;font-family:${EMAIL_FONT_STACK};font-size:14px;line-height:1.65;color:${EMAIL_COLORS.heading};`
      : tone === "muted"
        ? `margin:0;font-family:${EMAIL_FONT_STACK};font-size:12px;line-height:1.65;color:${EMAIL_COLORS.muted};`
        : `margin:0 0 16px;font-family:${EMAIL_FONT_STACK};font-size:14px;line-height:1.65;color:${EMAIL_COLORS.body};`;
  return `<p style="${style}">${escapeTextWithBreaks(text)}</p>`;
}

type PillTone = "info" | "success" | "warning" | "danger";

const PILL_TONES: Record<PillTone, { bg: string; color: string; border: string }> = {
  info: { bg: "#EEF3FF", color: "#2A5CE6", border: "#DCE4F9" },
  success: { bg: "#ECFDF5", color: "#047857", border: "#A7F3D0" },
  warning: { bg: "#FFFBEB", color: "#92400E", border: "#FDE68A" },
  danger: { bg: "#FEF2F2", color: "#B91C1C", border: "#FECACA" },
};

export function emailPill(label: string, tone: PillTone = "info"): string {
  const palette = PILL_TONES[tone];
  return `<div style="margin:0 0 14px;"><span style="display:inline-block;padding:4px 11px;border-radius:999px;background-color:${palette.bg};border:1px solid ${palette.border};font-family:${EMAIL_FONT_STACK};font-size:11px;font-weight:600;line-height:1.4;letter-spacing:0.02em;color:${palette.color};">${escapeHtml(label)}</span></div>`;
}

export function emailButton(options: {
  label: string;
  url: string;
  marginTop?: number;
}): string {
  const marginTop = options.marginTop ?? 24;
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:${marginTop}px 0 0;border-collapse:separate;line-height:100%;">
<tr>
<td align="center" bgcolor="${EMAIL_COLORS.accent}" style="background-color:${EMAIL_COLORS.accent};border-radius:8px;">
<a href="${escapeHtml(options.url)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 22px;font-family:${EMAIL_FONT_STACK};font-size:14px;font-weight:600;line-height:1.2;color:#ffffff;text-decoration:none;border-radius:8px;">${escapeHtml(options.label)}</a>
</td>
</tr>
</table>`;
}

export function emailAmountCard(options: { label: string; value: string }): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px;border-collapse:separate;">
<tr>
<td style="background-color:${EMAIL_COLORS.inset};border:1px solid ${EMAIL_COLORS.insetBorder};border-radius:12px;padding:18px 20px;">
<p style="margin:0 0 6px;font-family:${EMAIL_FONT_STACK};font-size:11px;font-weight:600;line-height:1.4;letter-spacing:0.06em;text-transform:uppercase;color:${EMAIL_COLORS.muted};">${escapeHtml(options.label)}</p>
<p style="margin:0;font-family:${EMAIL_FONT_STACK};font-size:28px;font-weight:700;line-height:1.2;color:${EMAIL_COLORS.heading};font-variant-numeric:tabular-nums;word-break:break-word;">${escapeHtml(options.value)}</p>
</td>
</tr>
</table>`;
}

export function emailMetaTable(
  rows: Array<{ label: string; value: string; mono?: boolean }>
): string {
  const body = rows
    .map((row, index) => {
      const border = index === 0 ? "" : `border-top:1px solid ${EMAIL_COLORS.insetBorder};`;
      const valueStyle = row.mono
        ? `font-family:${EMAIL_MONO_STACK};font-size:12px;`
        : "";
      return `<tr>
<td width="42%" style="padding:11px 0;${border}font-family:${EMAIL_FONT_STACK};font-size:13px;line-height:1.5;color:${EMAIL_COLORS.muted};vertical-align:top;">${escapeHtml(row.label)}</td>
<td align="right" style="padding:11px 0;${border}font-family:${EMAIL_FONT_STACK};font-size:13px;line-height:1.5;color:${EMAIL_COLORS.heading};font-weight:600;text-align:right;vertical-align:top;word-break:break-word;${valueStyle}">${escapeHtml(row.value)}</td>
</tr>`;
    })
    .join("\n");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px;border-collapse:collapse;">
${body}
</table>`;
}

export function emailCodeCard(code: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px;border-collapse:separate;">
<tr>
<td align="center" style="background-color:#F0F4FF;border:1px solid #DCE4F9;border-radius:12px;padding:24px 20px;">
<p style="margin:0;font-family:${EMAIL_MONO_STACK};font-size:34px;font-weight:700;line-height:1.2;letter-spacing:0.22em;color:${EMAIL_COLORS.heading};font-variant-numeric:tabular-nums;">${escapeHtml(code)}</p>
</td>
</tr>
</table>`;
}

export function renderEmailLayout(options: {
  title: string;
  previewText?: string;
  contentHtml: string;
  footerHtml?: string;
}): string {
  const title = escapeHtml(options.title);
  const preview = escapeHtml(
    (options.previewText ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 140)
  );
  const footer =
    options.footerHtml ??
    `<a href="${BRAND_HOME_URL}" target="_blank" rel="noopener noreferrer" style="color:${EMAIL_COLORS.accent};text-decoration:none;">Comparta</a> · You're receiving this because you have a Comparta account.`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="x-apple-disable-message-reformatting" />
<meta name="color-scheme" content="light only" />
<meta name="supported-color-schemes" content="light only" />
<title>${title}</title>
<style>
@media only screen and (max-width: 480px) {
  .email-wrap { padding: 16px 8px !important; }
  .email-pad { padding-left: 22px !important; padding-right: 22px !important; }
  .email-heading { font-size: 22px !important; }
}
</style>
</head>
<body style="margin:0;padding:0;background-color:${EMAIL_COLORS.background};-webkit-text-size-adjust:100%;">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${preview}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${EMAIL_COLORS.background}" style="background-color:${EMAIL_COLORS.background};border-collapse:collapse;">
<tr>
<td class="email-wrap" align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;border-collapse:collapse;border-radius:12px;background-color:${EMAIL_COLORS.surface};">
<tr>
<td class="email-pad" align="left" style="padding:28px 32px 20px;">
<a href="${BRAND_HOME_URL}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">
<img src="${BRAND_LOGO_URL}" width="132" alt="Comparta" style="display:block;border:0;outline:none;text-decoration:none;height:auto;width:132px;font-family:${EMAIL_FONT_STACK};font-size:18px;font-weight:700;color:${EMAIL_COLORS.heading};" />
</a>
</td>
</tr>
<tr>
<td class="email-pad" style="padding:0 32px;">
<div style="border-top:1px solid ${EMAIL_COLORS.dividers};font-size:1px;line-height:1px;">&nbsp;</div>
</td>
</tr>
<tr>
<td class="email-pad" align="left" style="padding:26px 32px 30px;">
${options.contentHtml}
</td>
</tr>
<tr>
<td class="email-pad" align="center" style="padding:0 32px;">
<div style="border-top:1px solid ${EMAIL_COLORS.dividers};font-size:1px;line-height:1px;">&nbsp;</div>
</td>
</tr>
<tr>
<td class="email-pad" align="left" style="padding:20px 32px 28px;font-family:${EMAIL_FONT_STACK};font-size:12px;line-height:1.6;color:${EMAIL_COLORS.muted};">
${footer}
</td>
</tr>
</table>
</td>
</tr>
</table>
</body>
</html>`;
}
