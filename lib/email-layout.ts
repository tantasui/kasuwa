/**
 * The HTML shell for every MyShop AI email. It reuses the site's styling: the logo,
 * the green patterned price card with the yellow amount (.pay-head), the numbered
 * receipt steps (.receipt-steps), yellow/green pill buttons (.pill-btn) and the footer
 * line. Tables and inline styles only, so it renders in Gmail, Outlook and phone apps;
 * the web fonts load where the client allows and fall back to system fonts elsewhere.
 */
import { config } from "./config";

// Site tokens (app/globals.css :root).
const C = {
  green: "#02462e",
  yellow: "#fec700",
  ink: "#10231a",
  muted: "#5a6660",
  mint: "#e3efe8",
  mintLine: "#d3e5da",
  pageBg: "#eef6f0",
  headLabel: "#cfe3d7",
  headSub: "#e3efe8",
};
const DISPLAY = "'Bricolage Grotesque', 'Helvetica Neue', Arial, sans-serif";
const BODY = "'Varela Round', 'Helvetica Neue', Arial, sans-serif";

export type EmailButton = { label: string; url: string; kind?: "yellow" | "green" };
export type EmailStep = { text: string; done: boolean; link?: { label: string; url: string } };

export interface EmailSpec {
  /** Inbox preview line. */
  preheader: string;
  /** The green price card: small label, big yellow amount, one line under it. */
  head: { label: string; amount: string; sub?: string };
  title: string;
  paragraphs?: string[];
  /** Label/value rows (delivery details, order info). Values may contain line breaks. */
  rows?: [string, string][];
  /** Highlighted box, e.g. a digital download. */
  callout?: { title: string; lines: string[]; button?: EmailButton };
  steps?: EmailStep[];
  buttons?: EmailButton[];
  /** Small print under the card, optionally with one link (shown as its label, not the raw URL). */
  note?: string;
  noteLink?: { label: string; url: string };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const linkify = (s: string) =>
  esc(s).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" style="color:${C.green};text-decoration:underline">${u}</a>`);
const br = (s: string) => linkify(s).replace(/\n/g, "<br>");

function button(b: EmailButton): string {
  const yellow = (b.kind ?? "yellow") === "yellow";
  const bg = yellow ? C.yellow : C.green;
  const fg = yellow ? C.green : "#ffffff";
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="display:inline-table;margin:0 8px 10px 0"><tr>
<td style="border-radius:999px;background:${bg}"><a href="${b.url}" target="_blank" style="display:inline-block;padding:13px 24px;font-family:${BODY};font-size:15px;font-weight:700;color:${fg};text-decoration:none;border-radius:999px">${esc(b.label)}</a></td>
</tr></table>`;
}

function steps(list: EmailStep[]): string {
  const rows = list
    .map((s, i) => {
      const circle = s.done
        ? `background:${C.green};color:#ffffff`
        : `background:${C.yellow};color:${C.green}`;
      const link = s.link
        ? `<br><a href="${s.link.url}" target="_blank" style="font-size:13px;color:${C.green};text-decoration:underline">${esc(s.link.label)}</a>`
        : "";
      return `<tr>
<td width="38" valign="top" style="padding:12px 0;border-top:1px solid ${C.mint}">
  <div style="width:26px;height:26px;line-height:26px;border-radius:50%;text-align:center;font-family:${DISPLAY};font-weight:800;font-size:13px;${circle}">${s.done ? "&#10003;" : i + 1}</div>
</td>
<td valign="top" style="padding:14px 0 12px;border-top:1px solid ${C.mint};font-family:${BODY};font-size:15px;line-height:1.45;color:${C.ink}">${esc(s.text)}${link}</td>
</tr>`;
    })
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0 4px">${rows}</table>`;
}

function rows(list: [string, string][]): string {
  const r = list
    .map(
      ([k, v]) => `<tr>
<td valign="top" style="padding:10px 12px 10px 0;border-top:1px solid ${C.mint};font-family:${BODY};font-size:14px;color:${C.green};font-weight:700;white-space:nowrap">${esc(k)}</td>
<td valign="top" style="padding:10px 0;border-top:1px solid ${C.mint};font-family:${BODY};font-size:15px;line-height:1.45;color:${C.ink}">${br(v)}</td>
</tr>`,
    )
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0 4px">${r}</table>`;
}

export function renderEmail(spec: EmailSpec): string {
  const site = config.publicUrl.replace(/\/$/, "");
  const pattern = `${site}/email/pattern-green.png`;
  const p = (spec.paragraphs ?? [])
    .map((t) => `<p style="margin:0 0 12px;font-family:${BODY};font-size:15px;line-height:1.55;color:${C.ink}">${br(t)}</p>`)
    .join("");
  const callout = spec.callout
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0 6px"><tr>
<td style="background:#f5f9f6;border:1px solid ${C.mintLine};border-radius:18px;padding:16px 18px">
  <div style="font-family:${DISPLAY};font-weight:800;font-size:17px;color:${C.green};margin:0 0 6px">${esc(spec.callout.title)}</div>
  ${spec.callout.lines.map((l) => `<div style="font-family:${BODY};font-size:15px;line-height:1.5;color:${C.ink};word-break:break-all">${br(l)}</div>`).join("")}
  ${spec.callout.button ? `<div style="margin-top:12px">${button(spec.callout.button)}</div>` : ""}
</td></tr></table>`
    : "";
  const buttons = spec.buttons?.length ? `<div style="margin:20px 0 0">${spec.buttons.map(button).join("")}</div>` : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${esc(spec.title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@600;800&family=Varela+Round&display=swap" rel="stylesheet">
</head>
<body style="margin:0;padding:0;background:${C.pageBg}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(spec.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.pageBg}">
<tr><td align="center" style="padding:28px 14px 36px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px">
    <tr><td style="padding:0 6px 16px">
      <a href="${site}" target="_blank" style="font-family:${DISPLAY};font-weight:800;font-size:22px;letter-spacing:-0.02em;color:${C.ink};text-decoration:none">MyShop<span style="color:${C.green}"> AI</span></a>
    </td></tr>
    <tr><td style="background:#ffffff;border:1px solid ${C.mintLine};border-radius:28px;overflow:hidden">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
        <tr><td background="${pattern}" style="background:${C.green} url('${pattern}') repeat;background-size:240px;border-radius:27px 27px 0 0;padding:24px 26px 26px">
          <div style="font-family:${BODY};font-size:14px;color:${C.headLabel}">${esc(spec.head.label)}</div>
          <div style="font-family:${DISPLAY};font-weight:800;font-size:40px;line-height:1.1;letter-spacing:-0.03em;color:${C.yellow};margin:2px 0">${esc(spec.head.amount)}</div>
          ${spec.head.sub ? `<div style="font-family:${BODY};font-size:14px;color:${C.headSub}">${esc(spec.head.sub)}</div>` : ""}
        </td></tr>
        <tr><td style="padding:24px 26px 26px">
          <h1 style="margin:0 0 12px;font-family:${DISPLAY};font-weight:800;font-size:24px;line-height:1.2;letter-spacing:-0.02em;color:${C.green}">${esc(spec.title)}</h1>
          ${p}${callout}${spec.steps ? steps(spec.steps) : ""}${spec.rows ? rows(spec.rows) : ""}${buttons}
        </td></tr>
      </table>
    </td></tr>
    ${spec.note || spec.noteLink ? `<tr><td style="padding:16px 8px 0;font-family:${BODY};font-size:13px;line-height:1.5;color:${C.muted};word-break:break-word">${spec.note ? br(spec.note) : ""}${spec.noteLink ? ` <a href="${spec.noteLink.url}" target="_blank" style="color:${C.green};text-decoration:underline">${esc(spec.noteLink.label)}</a>` : ""}</td></tr>` : ""}
    <tr><td style="padding:22px 8px 0;border-top:0">
      <div style="font-family:${DISPLAY};font-weight:800;font-size:16px;color:${C.ink}">MyShop<span style="color:${C.green}"> AI</span></div>
      <div style="font-family:${BODY};font-size:13px;line-height:1.5;color:${C.muted};margin-top:4px">Stores that take USD₮ from anywhere and pay sellers in naira. Payments on Celo, converted on Textile FX.<br><a href="${site}" target="_blank" style="color:${C.green}">${esc(site.replace(/^https?:\/\//, ""))}</a> · <a href="${site}/proof" target="_blank" style="color:${C.green}">Proof</a></div>
    </td></tr>
  </table>
</td></tr>
</table>
</body>
</html>`;
}

/** The same content as plain text, for clients that don't show HTML. */
export function renderText(spec: EmailSpec): string {
  const out: string[] = [spec.title, "", `${spec.head.label}: ${spec.head.amount}${spec.head.sub ? ` (${spec.head.sub})` : ""}`];
  if (spec.paragraphs?.length) out.push("", ...spec.paragraphs);
  if (spec.callout) {
    out.push("", `${spec.callout.title}:`, ...spec.callout.lines);
    if (spec.callout.button) out.push(spec.callout.button.url);
  }
  if (spec.steps) out.push("", ...spec.steps.map((s, i) => `${s.done ? "✓" : i + 1}. ${s.text}${s.link ? ` (${s.link.url})` : ""}`));
  if (spec.rows) out.push("", ...spec.rows.map(([k, v]) => `${k}: ${v.replace(/\n/g, ", ")}`));
  if (spec.buttons) out.push("", ...spec.buttons.map((b) => `${b.label}: ${b.url}`));
  if (spec.note || spec.noteLink) out.push("", [spec.note, spec.noteLink && `${spec.noteLink.label}: ${spec.noteLink.url}`].filter(Boolean).join(" "));
  out.push("", "MyShop AI");
  return out.join("\n");
}
