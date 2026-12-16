// @effect-diagnostics globalDate:off
import type { StoreDb } from "../../store/StoreDb.ts";
import type { MailEnvelopeRecord } from "./envelopeReader.ts";

const FIXTURE_AVATARS: Record<
  string,
  { readonly avatar?: string; readonly initials: string; readonly tint: string }
> = {
  "annelie@tidewell.co": { avatar: "/avatars/annelie.jpg", initials: "AK", tint: "a" },
  "sanne@tidewell.co": { avatar: "/avatars/sanne.jpg", initials: "SH", tint: "b" },
  "thabo@tidewell.co": { avatar: "/avatars/thabo.jpg", initials: "TM", tint: "c" },
  "daniel@kessler-legal.co": { avatar: "/avatars/daniel.jpg", initials: "DK", tint: "d" },
  "joris@tidewell.co": { avatar: "/avatars/joris.jpg", initials: "JV", tint: "e" },
  "ines@tidewell.co": { avatar: "/avatars/ines.jpg", initials: "IC", tint: "f" },
  "kgomotso@apple-dev.example": { avatar: "/avatars/kgomotso.jpg", initials: "KD", tint: "g" },
  "dirk@tidewell.co": { initials: "DB", tint: "e" },
};

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export function formatShortTime(ts: number, useUtc = true): string {
  const d = new Date(ts);
  const h = useUtc ? d.getUTCHours() : d.getHours();
  const m = useUtc ? d.getUTCMinutes() : d.getMinutes();
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function formatDayGroup(ts: number, nowMs: number, useUtc = true): string {
  const d = new Date(ts);
  const now = new Date(nowMs);
  const dayStart = useUtc
    ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
    : new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const nowStart = useUtc
    ? Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
    : new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const diffDays = Math.round((nowStart - dayStart) / 86_400_000);
  if (diffDays <= 0) {
    return "Today";
  }
  if (diffDays === 1) {
    return "Yesterday";
  }
  const dow = DAY_NAMES[useUtc ? d.getUTCDay() : d.getDay()] ?? "Mon";
  const mon = MONTH_NAMES[useUtc ? d.getUTCMonth() : d.getMonth()] ?? "Jan";
  const dayNum = useUtc ? d.getUTCDate() : d.getDate();
  return `${dow} ${String(dayNum)} ${mon}`;
}

const RFC2047_WORD_RE = /=\?([^?]+)\?([bq])\?([^?]*)\?=/gi;
const RFC2047_RUN_RE = /(?:=\?[^?]+\?[bq]\?[^?]*\?=(?:\s+(?==\?))?)+/gi;

function decodeQuotedPrintableBytes(raw: string): Uint8Array {
  const bytes: Array<number> = [];
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === "_") {
      bytes.push(0x20);
    } else if (ch === "=" && i + 2 < raw.length) {
      const hex = Number.parseInt(raw.slice(i + 1, i + 3), 16);
      if (Number.isFinite(hex)) {
        bytes.push(hex);
        i += 2;
      } else {
        bytes.push(ch.charCodeAt(0));
      }
    } else if (ch !== undefined) {
      bytes.push(ch.charCodeAt(0));
    }
  }
  return Uint8Array.from(bytes);
}

function concatUint8Arrays(chunks: ReadonlyArray<Uint8Array>): Uint8Array {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

function decodeCharsetBytes(charset: string, chunks: ReadonlyArray<Uint8Array>): string {
  const merged = concatUint8Arrays(chunks);
  try {
    return new TextDecoder(charset, { fatal: false }).decode(merged);
  } catch {
    return new TextDecoder("utf-8", { fatal: false }).decode(merged);
  }
}

function parseEncodedWordPart(match: RegExpExecArray): {
  readonly charset: string;
  readonly bytes: Uint8Array;
} {
  const rawCharset = (match[1] ?? "utf-8").trim().toLowerCase();
  const charset = rawCharset === "utf8" ? "utf-8" : rawCharset;
  const encoding = (match[2] ?? "").toLowerCase();
  const payload = match[3] ?? "";
  const bytes =
    encoding === "b"
      ? Uint8Array.from(Buffer.from(payload, "base64"))
      : decodeQuotedPrintableBytes(payload);
  return { charset, bytes };
}

function decodeEncodedWordRun(run: string): string {
  const parts = Array.from(run.matchAll(RFC2047_WORD_RE), parseEncodedWordPart);
  if (parts.length === 0) return run;
  let out = "";
  let currentCharset = parts[0]?.charset ?? "utf-8";
  let chunks: Array<Uint8Array> = [];
  for (const part of parts) {
    if (part.charset !== currentCharset) {
      out += decodeCharsetBytes(currentCharset, chunks);
      currentCharset = part.charset;
      chunks = [];
    }
    chunks.push(part.bytes);
  }
  return out + decodeCharsetBytes(currentCharset, chunks);
}

/** Decodes RFC 2047 MIME encoded-words, joining adjacent same-charset chunks before UTF-8 decoding. */
export function decodeMimeHeaderWord(input: string): string {
  if (!input.includes("=?")) return input;
  return input.replace(RFC2047_RUN_RE, (run) => decodeEncodedWordRun(run));
}

export function personMeta(
  email: string,
  name: string,
  isFixture: boolean,
): { readonly avatar?: string; readonly initials: string; readonly tint: string } {
  if (isFixture) {
    const hit = FIXTURE_AVATARS[email.toLowerCase()];
    if (hit !== undefined) {
      return hit;
    }
  }
  const decoded = decodeMimeHeaderWord(name)
    .replace(/^['"<\s]+|['">\s]+$/g, "")
    .trim();
  const tokens = decoded
    .split(/[\s._-]+/)
    .map((t) => t.replace(/^[^\p{L}\p{N}]+/u, ""))
    .filter((t) => t.length > 0);
  const first = Array.from(tokens[0] ?? "")[0];
  const second = Array.from(tokens[1] ?? "")[0];
  const fallback = Array.from(decoded.replace(/[^\p{L}\p{N}]/gu, "")).slice(0, 2);
  let initials = "ML";
  if (first !== undefined && second !== undefined) {
    initials = `${first}${second}`.toUpperCase();
  } else if (fallback.length > 0) {
    initials = fallback.join("").toUpperCase();
  }
  return { initials, tint: "b" };
}

export function makeThreadAndInboxIds(
  env: MailEnvelopeRecord,
  isFixture: boolean,
): { readonly threadId: string; readonly inboxId: string } {
  if (isFixture) {
    return {
      threadId: `mail-conv-${String(env.conversationId)}`,
      inboxId: `mail-${String(env.conversationId)}`,
    };
  }
  return {
    threadId: `mail:${env.accountId}:conv-${String(env.conversationId)}`,
    inboxId: `mail:${env.accountId}:${String(env.conversationId)}`,
  };
}

const PERSONAL_MAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "proton.me",
  "protonmail.com",
  "yahoo.com",
  "fastmail.com",
]);

function isLikelyPersonalMailAddress(address: string): boolean {
  const domain = address.split("@")[1]?.toLowerCase() ?? "";
  return PERSONAL_MAIL_DOMAINS.has(domain);
}

export function ensureMailAccount(
  store: StoreDb,
  options: {
    readonly accountId: string;
    readonly accountAddress: string;
    readonly displayName?: string | undefined;
    readonly isPersonalHint?: boolean | undefined;
    readonly isFixture: boolean;
  },
): string {
  const { accountId, accountAddress, isFixture } = options;
  const isPersonal = isFixture
    ? accountAddress.includes("stoffberg.dev")
    : (options.isPersonalHint ?? isLikelyPersonalMailAddress(accountAddress));
  let displayName = options.displayName ?? accountAddress;
  let label = options.displayName ?? accountAddress;
  let signatureText = "";
  if (isFixture) {
    displayName = isPersonal ? "Personal mail" : "Work mail";
    label = isPersonal ? "Personal" : "Work";
    signatureText = isPersonal ? "Cheers, Dirk" : "Cheers, Dirk Beukes · Tidewell";
  }
  store.upsertAccount({
    id: accountId,
    source: "mail",
    displayName,
    label,
    address: accountAddress,
    isPersonal,
    freshness: "live",
    enabled: true,
    signatureText,
  });
  return accountId;
}
