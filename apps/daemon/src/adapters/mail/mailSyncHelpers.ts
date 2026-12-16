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
  const parts = name.trim().split(/\s+/);
  const initials =
    parts.length >= 2
      ? `${parts[0]?.[0] ?? "A"}${parts[1]?.[0] ?? "B"}`.toUpperCase()
      : name.slice(0, 2).toUpperCase() || "ML";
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
  accountId: string,
  accountAddress: string,
  isFixture: boolean,
): string {
  if (store.getAccountSeq(accountId) !== undefined) {
    return accountId;
  }
  const isPersonal = isFixture
    ? accountAddress.includes("stoffberg.dev")
    : isLikelyPersonalMailAddress(accountAddress);
  let displayName = accountAddress;
  let label = accountAddress;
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
