import type { MailThreadMessage } from "@airdust/contracts";

import { MAIL_NOT_DOWNLOADED } from "./mailNotDownloaded.ts";
import { describeWhoToWhom } from "./mailPeople.ts";
import { formatDays, formatFullMoment } from "./pastTime.ts";
import { type MailFit } from "./printedMailFit.ts";

export { fitMailsToPage, type MailFit } from "./printedMailFit.ts";

/** An A4 page as the screen counts it, in CSS pixels. */
export const PAGE = { width: (210 / 25.4) * 96, height: (297 / 25.4) * 96 };

const CONTENT_POLICY =
  "default-src 'none'; img-src data: https:; font-src data:; style-src 'unsafe-inline'";

const TEXT_WIDTH = (170 / 25.4) * 96;

/** On screen the text runs on in columns of one page each, so it breaks where the paper does. */
const PAGE_CSS = `
  @page { size: 210mm 297mm; margin: 20mm; }
  @media screen {
    html { overflow: hidden; }
    body {
      width: 170mm;
      height: 257mm;
      margin: 20mm;
      columns: 170mm auto;
      column-gap: 40mm;
      column-fill: auto;
    }
  }
  html { color-scheme: light; background: #ffffff; color: #18181b; print-color-adjust: exact; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
    font-size: 11pt;
    line-height: 1.5;
    overflow-wrap: break-word;
  }
  @media print { body { margin: 0; } }
  h1 { margin: 0 0 4pt; font-size: 17pt; line-height: 1.25; }
  h2 { margin: 18pt 0 4pt; font-size: 11pt; break-after: avoid; }
  .about {
    margin: 0 0 14pt;
    padding-bottom: 8pt;
    border-bottom: 1px solid #dcdcdc;
    font-size: 9pt;
    color: #666666;
  }
  .about + h2 { margin-top: 0; }
  .mail { contain: paint; }
  .missing { font-size: 9pt; color: #666666; }`;

const MAIL_CSS = `
  * { page: auto !important; break-before: auto !important; break-after: auto !important; }
  p { margin: 0 0 8pt; }
  img { break-inside: avoid; }
  tr { break-inside: avoid; }
  pre, code { white-space: pre-wrap; }
  a { color: inherit; }`;

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

const STYLE_SHEET = /<style\b[^>]*>[\s\S]*?<\/style>/gi;
const MEDIA_RULE = /@media[^{;]*/gi;
const WIDTH_RANGE = /\(\s*(min|max)-(?:device-)?width\s*:\s*([\d.]+)(px|r?em)\s*\)/gi;

/** Answers a question about the width as the page would, with one that is always or never so. */
function answerWidth(_: string, side: string, width: string, unit: string): string {
  const pixels = Number(width) * (unit.toLowerCase() === "px" ? 1 : 16);
  const isSo = side.toLowerCase() === "min" ? TEXT_WIDTH >= pixels : TEXT_WIDTH <= pixels;
  return isSo ? "(min-width: 0)" : "(max-width: 0)";
}

/** Has the rules a mail keeps for a screen, for paper and for a width come out alike on both. */
function settleMediaRules(html: string): string {
  return html.replace(STYLE_SHEET, (sheet) =>
    sheet.replace(MEDIA_RULE, (rule) =>
      rule.replace(/\b(?:print|screen)\b/gi, "all").replace(WIDTH_RANGE, answerWidth),
    ),
  );
}

/** Each mail stands apart, so the styles of one cannot reach the others or the page. */
function printBody(mail: MailThreadMessage, fit?: MailFit): string {
  const paragraphs = mail.bodyParagraphs.map(
    (paragraph) => `<p>${escapeHtml(paragraph).replaceAll("\n", "<br>")}</p>`,
  );
  const body =
    fit?.html ??
    `<style>${MAIL_CSS}</style>${settleMediaRules(mail.bodyHtml ?? paragraphs.join(""))}`;
  const scale = fit?.scale ?? 1;
  const missing = mail.isPartial ? `<p class="missing">${MAIL_NOT_DOWNLOADED}</p>` : "";
  return `<div class="mail" style="zoom: ${String(scale)}"><div><template shadowrootmode="open">${body}</template></div></div>${missing}`;
}

function describeConversation(mails: ReadonlyArray<MailThreadMessage>): string {
  if (mails.length === 0) return "0 mails";
  const times = mails.map((mail) => mail.createdAt);
  return `${String(mails.length)} mails, ${formatDays(Math.min(...times), Math.max(...times))}`;
}

function describeMail(mail: MailThreadMessage): string {
  return `${describeWhoToWhom(mail)}, ${formatDays(mail.createdAt, mail.createdAt)}`;
}

function printWithSender(mail: MailThreadMessage, fit?: MailFit): string {
  const sender = mail.senderName || mail.senderEmail;
  return `<h2>${escapeHtml(`${sender}, ${formatFullMoment(mail.createdAt)}`)}</h2>${printBody(mail, fit)}`;
}

/**
 * Writes mails as a document for paper. What it shows on screen is what is printed. The fits are
 * those `fitMailsToPage` found, one for each mail.
 */
export function buildPrintedMail(
  subject: string,
  mails: ReadonlyArray<MailThreadMessage>,
  fits: ReadonlyArray<MailFit> = [],
): string {
  const [only] = mails;
  const isOne = mails.length === 1 && only !== undefined;
  const about = isOne ? describeMail(only) : describeConversation(mails);
  const bodies = isOne
    ? printBody(only, fits[0])
    : mails.map((mail, index) => printWithSender(mail, fits[index])).join("");
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${CONTENT_POLICY}" />
<title>${escapeHtml(subject)}</title>
<style>${PAGE_CSS}</style>
</head>
<body><h1>${escapeHtml(subject)}</h1><p class="about">${escapeHtml(about)}</p>${bodies}</body>
</html>`;
}

/** Counts the pages of a printed mail that is shown on screen. */
export function countPages(doc: Document): number {
  return Math.max(1, Math.round(doc.documentElement.scrollWidth / PAGE.width));
}
