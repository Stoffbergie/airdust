import type { ChatSourceId, SourcePartView } from "@airdust/contracts";
import { isPlaceholderAccount } from "@airdust/shared/accountKey";

import { accountNeedsSignIn, CHAT_SIGN_IN_WORDS, findUsedAccount } from "./chatSignInWords.ts";
import type { FailureNotice } from "./notices.ts";
import type {
  AccountSummary,
  ConfiguredSourceId,
  SourceStatusSummary,
  SystemPermissionsState,
} from "./workspaceTypes.ts";

export interface FirstRunSourceItem {
  readonly id: string;
  readonly name: string;
  readonly note?: string | undefined;
  readonly isOn: boolean;
}

export interface FirstRunTileData {
  readonly id: ConfiguredSourceId;
  readonly title: string;
  readonly isOn: boolean;
  readonly isSignedOut: boolean;
  readonly countLabel?: string | undefined;
  readonly staticLabel: string;
  /** Set while its app cannot be read, which the label says. */
  readonly isBlocked?: boolean | undefined;
  readonly items: ReadonlyArray<FirstRunSourceItem>;
  readonly loadError?: FailureNotice | undefined;
  readonly isRetrying?: boolean | undefined;
}

const TILE_TITLES: Readonly<Record<ConfiguredSourceId, string>> = {
  mail: "Mail",
  teams: "Teams",
  calendar: "Calendar",
  notes: "Notes",
  reminders: "Reminders",
  slack: "Slack",
  whatsapp: "WhatsApp",
};

const SOURCE_ORDER: ReadonlyArray<ConfiguredSourceId> = [
  "mail",
  "teams",
  "calendar",
  "notes",
  "reminders",
  "slack",
  "whatsapp",
];

function formatCountLabel(
  items: ReadonlyArray<FirstRunSourceItem>,
  singular: string,
  plural: string,
): string {
  const total = items.length;
  const active = items.filter((item) => item.isOn).length;
  const noun = total === 1 ? singular : plural;
  if (active === total || active === 0) return `${String(total)} ${noun}`;
  return `${String(active)} of ${String(total)} ${plural}`;
}

function buildMailTile(args: {
  readonly source: SourceStatusSummary | undefined;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly permissions: SystemPermissionsState;
  readonly isSourceOff: boolean;
  readonly isDiscovering: boolean;
}): FirstRunTileData {
  const { source, accounts, permissions, isSourceOff, isDiscovering } = args;
  const mailAccounts = accounts.filter((account) => account.source === "mail");
  const items: Array<FirstRunSourceItem> = mailAccounts.map((account) => {
    const name = account.label || account.displayName || account.address;
    return {
      id: account.id,
      name,
      note: account.address !== name ? account.address : undefined,
      isOn: account.enabled,
    };
  });
  const isDisabled = isSourceOff || source?.state === "off";
  const isOn = items.length > 0 ? items.some((item) => item.isOn) : isDiscovering && !isDisabled;
  let staticLabel = source?.summary ?? "No accounts";
  if (permissions.fullDiskAccess === "denied") staticLabel = "Full Disk Access off";
  else if (isDisabled && items.length === 0) staticLabel = "Off";
  else if (isDiscovering && items.length === 0) staticLabel = "Finding accounts…";
  return {
    id: "mail",
    title: TILE_TITLES.mail,
    isOn,
    isSignedOut: false,
    countLabel: items.length > 0 ? formatCountLabel(items, "account", "accounts") : undefined,
    staticLabel,
    items,
  };
}

function buildCalendarTile(
  source: SourceStatusSummary | undefined,
  accounts: ReadonlyArray<AccountSummary>,
  permissions: SystemPermissionsState,
): FirstRunTileData {
  const calendars = accounts.filter((account) => account.source === "calendar");
  const items: Array<FirstRunSourceItem> = calendars.map((account) => ({
    id: account.id,
    name: account.displayName,
    note: account.displayName.startsWith(account.label) ? undefined : account.label,
    isOn: account.enabled,
  }));
  const isOn = items.some((item) => item.isOn);
  const staticLabel =
    permissions.calendar === "denied"
      ? "Access turned off"
      : (source?.summary ?? "No calendars found");
  return {
    id: "calendar",
    title: TILE_TITLES.calendar,
    isOn,
    isSignedOut: false,
    countLabel: items.length > 0 ? formatCountLabel(items, "calendar", "calendars") : undefined,
    staticLabel,
    items,
  };
}

const PART_LABELS = {
  notes: { singular: "folder", plural: "folders", empty: "No notes found" },
  reminders: { singular: "list", plural: "lists", empty: "No lists found" },
} as const;

function resolvePartCountLabel(
  items: ReadonlyArray<FirstRunSourceItem>,
  hasLoadError: boolean,
  labels: { readonly singular: string; readonly plural: string },
): string | undefined {
  if (items.length > 0) return formatCountLabel(items, labels.singular, labels.plural);
  return hasLoadError ? `Could not load ${labels.plural}` : undefined;
}

function buildPartTile(args: {
  readonly id: "notes" | "reminders";
  readonly source: SourceStatusSummary | undefined;
  readonly isSourceOff: boolean;
  readonly isActivating: boolean;
  readonly parts: ReadonlyArray<SourcePartView> | undefined;
  readonly loadError: FailureNotice | undefined;
  readonly isRetrying: boolean;
  readonly permissions: SystemPermissionsState;
}): FirstRunTileData {
  const { id, source, isSourceOff, isActivating, parts, loadError, isRetrying, permissions } = args;
  const labels = PART_LABELS[id];
  const isDisabled = !isActivating && (isSourceOff || source?.state === "off");
  const items: Array<FirstRunSourceItem> = (parts ?? []).map((part) => ({
    id: part.id,
    name: part.name,
    note: part.note,
    isOn: isDisabled ? false : part.isOn,
  }));
  const isSourceOn = isActivating || (!isDisabled && source?.state === "on");
  const isOn =
    isSourceOn && (items.length === 0 ? source?.configured === true : items.some((p) => p.isOn));
  const hasLoadError = parts === undefined && loadError !== undefined;
  return {
    id,
    title: TILE_TITLES[id],
    isOn,
    isSignedOut: false,
    countLabel: resolvePartCountLabel(items, hasLoadError, labels),
    staticLabel:
      permissions.fullDiskAccess === "denied"
        ? "Full Disk Access off"
        : (source?.summary ?? labels.empty),
    items,
    loadError: hasLoadError ? loadError : undefined,
    isRetrying,
  };
}

const FIRST_STEPS: Readonly<Record<ChatSourceId, string>> = {
  teams: "Sign in to add",
  slack: "Sign in to add",
  whatsapp: "Click to add",
};

function describeOnlyAccount(account: AccountSummary, title: string) {
  if (account.enabled && account.freshness === "permission_required") {
    return { staticLabel: "Full Disk Access off", isBlocked: true };
  }
  const label = account.label || account.displayName;
  return { staticLabel: label === title ? account.address || label : label };
}

function buildChatTile(args: {
  readonly id: ChatSourceId;
  readonly source: SourceStatusSummary | undefined;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly isSigningIn: boolean;
}): FirstRunTileData {
  const { id, source, accounts, isSigningIn } = args;
  const allAccounts = accounts.filter(
    (account) => account.source === id && !isPlaceholderAccount(account.id),
  );
  const current = findUsedAccount(allAccounts);
  const chatAccounts = id === "whatsapp" && current ? [current] : allAccounts;
  if (chatAccounts.length === 0) {
    return {
      id,
      title: TILE_TITLES[id],
      isOn: false,
      isSignedOut: true,
      staticLabel: isSigningIn ? CHAT_SIGN_IN_WORDS[id].busyLabel : FIRST_STEPS[id],
      items: [],
    };
  }
  const anyNeedsSignIn = chatAccounts.some(accountNeedsSignIn);
  const [only] = chatAccounts;
  if (only !== undefined && chatAccounts.length === 1 && !anyNeedsSignIn) {
    return {
      id,
      title: TILE_TITLES[id],
      isOn: only.enabled,
      isSignedOut: false,
      ...describeOnlyAccount(only, TILE_TITLES[id]),
      items: [],
    };
  }
  const items: Array<FirstRunSourceItem> = chatAccounts.map((account) => {
    const label = account.label || account.displayName;
    const isExpired = accountNeedsSignIn(account);
    let note = account.address !== label ? account.address : undefined;
    if (isExpired) note = note === undefined ? "Needs sign-in" : `${note} · Needs sign-in`;
    return {
      id: account.id,
      name: label,
      note,
      isOn: account.enabled,
    };
  });
  const noun = id === "whatsapp" ? "account" : "workspace";
  return {
    id,
    title: TILE_TITLES[id],
    isOn: items.some((item) => item.isOn),
    isSignedOut: false,
    countLabel: formatCountLabel(items, noun, `${noun}s`),
    staticLabel: source?.summary ?? "",
    items,
  };
}

export interface FirstRunTilesArgs {
  readonly sources: ReadonlyArray<SourceStatusSummary>;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly permissions: SystemPermissionsState;
  readonly sourceOff?: Partial<Record<ConfiguredSourceId, boolean>> | undefined;
  readonly activating?: Partial<Record<"notes" | "reminders", boolean>> | undefined;
  readonly isDiscoveringMail?: boolean | undefined;
  readonly notesParts: ReadonlyArray<SourcePartView> | undefined;
  readonly notesError?: FailureNotice | undefined;
  readonly notesRetrying?: boolean | undefined;
  readonly remindersParts: ReadonlyArray<SourcePartView> | undefined;
  readonly remindersError?: FailureNotice | undefined;
  readonly remindersRetrying?: boolean | undefined;
  readonly signingIn: Readonly<Record<ChatSourceId, boolean>>;
}

/** Builds the source tiles shown in onboarding. WhatsApp has one when it is on this Mac. */
export function buildFirstRunTiles(args: FirstRunTilesArgs): Array<FirstRunTileData> {
  const byId = new Map(args.sources.map((source) => [source.id, source]));
  const hasWhatsApp = args.accounts.some(({ source }) => source === "whatsapp");
  const shown = SOURCE_ORDER.filter((id) => id !== "whatsapp" || hasWhatsApp);
  return shown.map((id) => {
    const source = byId.get(id);
    if (id === "mail") {
      return buildMailTile({
        source,
        accounts: args.accounts,
        permissions: args.permissions,
        isSourceOff: args.sourceOff?.mail === true,
        isDiscovering: args.isDiscoveringMail === true,
      });
    }
    if (id === "calendar") return buildCalendarTile(source, args.accounts, args.permissions);
    if (id === "notes") {
      return buildPartTile({
        id,
        source,
        isSourceOff: args.sourceOff?.notes === true,
        isActivating: args.activating?.notes === true,
        parts: args.notesParts,
        loadError: args.notesError,
        isRetrying: args.notesRetrying === true,
        permissions: args.permissions,
      });
    }
    if (id === "reminders") {
      return buildPartTile({
        id,
        source,
        isSourceOff: args.sourceOff?.reminders === true,
        isActivating: args.activating?.reminders === true,
        parts: args.remindersParts,
        loadError: args.remindersError,
        isRetrying: args.remindersRetrying === true,
        permissions: args.permissions,
      });
    }
    return buildChatTile({
      id,
      source,
      accounts: args.accounts,
      isSigningIn: args.signingIn[id],
    });
  });
}
