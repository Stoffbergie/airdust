import type { MailProvider } from "@airdust/contracts";
import { nameMailbox } from "@airdust/shared/automaticMail";

import { sqlAll } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { storeAccountsWithNames } from "../returningAccountNames.ts";
import type { MailEnvelopeRecord } from "./envelopeReader.ts";
import type { ResolvedAppleMailAccount } from "./mailMetadata.ts";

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

/** What to call the sender of a mail in Apple Mail's index, which has the address of a nameless one. */
export function nameSender(name: string, email: string): string {
  return nameMailbox(decodeMimeHeaderWord(name), email.trim());
}

const MAX_NAME_LENGTH = 200;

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
    .slice(0, MAX_NAME_LENGTH)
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
      threadId: `mail-conv-${env.conversationId}`,
      inboxId: `mail-${env.conversationId}`,
    };
  }
  return {
    threadId: `mail:${env.accountId}:conv-${env.conversationId}`,
    inboxId: `mail:${env.accountId}:${env.conversationId}`,
  };
}

/** The inbox row id that goes with a synced mail thread id. */
export function inboxIdOfThread(threadId: string): string {
  return threadId.replace(/:conv-([^:]+)$/, ":$1");
}

function threadIdOfInboxId(inboxId: string): string {
  return inboxId.includes(":")
    ? inboxId.replace(/:([^:]+)$/, ":conv-$1")
    : inboxId.replace(/^mail-/, "mail-conv-");
}

/** Moves queued draft replies and pending drafts to a conversation's new thread id after rebuild. */
export function migrateConversationThreadRefs(
  store: StoreDb,
  previousInboxId: string,
  nextInboxId: string,
): void {
  const prevThreadId = threadIdOfInboxId(previousInboxId);
  const nextThreadId = threadIdOfInboxId(nextInboxId);
  if (prevThreadId === nextThreadId) return;
  store.db
    .prepare(
      `UPDATE outbox SET payload_json = json_set(payload_json, '$.threadId', ?)
       WHERE json_extract(payload_json, '$.threadId') = ?`,
    )
    .run(nextThreadId, prevThreadId);
  store.db
    .prepare(
      `UPDATE drafts SET reply_json = json_set(reply_json, '$.threadId', ?)
       WHERE json_extract(reply_json, '$.threadId') = ?`,
    )
    .run(nextThreadId, prevThreadId);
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

/** Whether an address is at a provider that anybody can have one at, and not at a company. */
export function isLikelyPersonalMailAddress(address: string): boolean {
  const domain = address.split("@")[1]?.toLowerCase() ?? "";
  return PERSONAL_MAIL_DOMAINS.has(domain);
}

/** What replies and the account list depend on, to tell whether it changed. */
export function readMailAccounts(store: StoreDb): string {
  return JSON.stringify(
    sqlAll(
      store.db,
      `SELECT id, label, address, json_extract(meta_json, '$.aliases') AS aliases,
              json_extract(meta_json, '$.isAddressGuessed') AS is_address_guessed,
              json_extract(meta_json, '$.mailProvider') AS mail_provider
       FROM accounts WHERE source = 'mail' ORDER BY id`,
    ),
  );
}

function ensureMailAccount(
  store: StoreDb,
  options: {
    readonly accountId: string;
    readonly accountAddress: string;
    readonly isAddressGuessed: boolean;
    readonly aliases: ReadonlyArray<string> | undefined;
    readonly displayName?: string | undefined;
    readonly isPersonalHint?: boolean | undefined;
    readonly provider: MailProvider | undefined;
    readonly isFixture: boolean;
  },
): string {
  const { accountId, accountAddress, isFixture } = options;
  const isPersonal = isFixture
    ? accountAddress.includes("home.example")
    : (options.isPersonalHint ?? isLikelyPersonalMailAddress(accountAddress));
  let displayName = options.displayName ?? accountAddress;
  let label = options.displayName ?? accountAddress;
  let provider = options.provider;
  if (isFixture) {
    displayName = isPersonal ? "Personal mail" : "Work mail";
    label = isPersonal ? "Personal" : "Work";
    provider = isPersonal ? "icloud" : "google";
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
  });
  store.db
    .prepare(
      `UPDATE accounts SET meta_json = json_set(meta_json, '$.isAddressGuessed', json(?)) WHERE id = ?`,
    )
    .run(JSON.stringify(options.isAddressGuessed), accountId);
  if (options.aliases !== undefined) {
    store.db
      .prepare(
        `UPDATE accounts SET meta_json = json_set(meta_json, '$.aliases', json(?)) WHERE id = ?`,
      )
      .run(JSON.stringify(options.aliases), accountId);
  }
  if (provider !== undefined) {
    store.db
      .prepare(
        `UPDATE accounts SET meta_json = json_set(meta_json, '$.mailProvider', ?) WHERE id = ?`,
      )
      .run(provider, accountId);
  }
  return accountId;
}

/** The address of an account in lower case, or nothing when it is only a guess. */
export function readOwnAddress(account: ResolvedAppleMailAccount | undefined): string | null {
  return account === undefined || account.isEmailGuessed ? null : account.email.toLowerCase();
}

/** Stores the accounts found in Apple Mail, and gives the ones that came back their name again. */
export function storeMailAccounts(
  store: StoreDb,
  accounts: ReadonlyMap<string, ResolvedAppleMailAccount>,
  isFixture: boolean,
): void {
  const markOwnAddress = store.db.prepare(
    `UPDATE identity_endpoints SET is_self = (subject_id IS :address)
     WHERE account_id = :accountId AND source = 'mail' AND is_self <> (subject_id IS :address)`,
  );
  const storeAccounts = (): void => {
    for (const account of accounts.values()) {
      markOwnAddress.run({ address: readOwnAddress(account), accountId: account.accountId });
      ensureMailAccount(store, {
        accountId: account.accountId,
        accountAddress: account.email,
        isAddressGuessed: account.isEmailGuessed,
        aliases: account.aliases,
        displayName: account.displayName,
        isPersonalHint: account.isPersonal,
        provider: account.provider,
        isFixture,
      });
    }
  };
  storeAccountsWithNames(store, "mail", { presentIds: new Set(accounts.keys()), storeAccounts });
}
