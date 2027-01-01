import type {
  AccountSummary,
  ChatSourceId,
  ConfiguredSourceId,
  SourceConfigMap,
  SourceStatusSummary,
  SystemPermissionsState,
} from "@airdust/contracts";
import { isPlaceholderAccount } from "@airdust/shared/accounts/accountKey";
import { isChatSource } from "@airdust/shared/accounts/chatSources";

import { OWN_NOTES_ACCOUNT_ID } from "../../notes/store/OwnNotes.ts";

/** Context used to project real source status summaries for onboarding and Settings. */
export interface SourceSummaryContext {
  readonly configs: SourceConfigMap;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly mode: "live" | "local-fixtures";
  readonly permissions: SystemPermissionsState;
  readonly calendarStatus?: "unknown" | "granted" | "denied" | "not_asked" | undefined;
  readonly failingSources: ReadonlyArray<ConfiguredSourceId>;
  readonly noteFolderCount: number;
  readonly reminderListCount: number;
  readonly channelCounts: Readonly<Record<ChatSourceId, number>>;
}

function hasSampleTeamsCalendar(ctx: SourceSummaryContext, source: ConfiguredSourceId): boolean {
  return (
    source === "calendar" &&
    ctx.mode === "local-fixtures" &&
    ctx.configs.calendar.cals.teams &&
    ctx.configs.calendar.isOff !== true
  );
}

/** Whether a source is used, switched off in Settings, or has no sign-in to read with. */
export function findSourceState(
  ctx: SourceSummaryContext,
  source: ConfiguredSourceId,
): SourceStatusSummary["state"] {
  const accounts = ctx.accounts.filter(
    (account) =>
      account.source === source &&
      account.id !== OWN_NOTES_ACCOUNT_ID &&
      !isPlaceholderAccount(account.id),
  );
  const enabled = accounts.filter((account) => account.enabled);
  const isChat = isChatSource(source);
  if (enabled.length > 0 || hasSampleTeamsCalendar(ctx, source)) {
    return isChat && enabled.every(needsSignIn) ? "signed_out" : "on";
  }
  if (ctx.configs[source].isOff === true || (ctx.configs[source].offAccountIds ?? []).length > 0) {
    return "off";
  }
  if (isChat) return "signed_out";
  return accounts.length > 0 ? "off" : "on";
}

/** Whether a chat account has no sign-in that still works. WhatsApp needs Full Disk Access instead. */
function needsSignIn({ source, freshness }: AccountSummary): boolean {
  const isKeychainLocked = freshness === "permission_required" && source !== "whatsapp";
  return freshness === "reconnect_required" || isKeychainLocked;
}

/** Writes a number with its noun, such as "2 channels". */
export function plural(n: number, singular: string): string {
  return `${String(n)} ${n === 1 ? singular : `${singular}s`}`;
}
