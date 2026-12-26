import type { SourcePartView } from "@airdust/contracts";
import { isPlaceholderAccount } from "@airdust/shared/accountKey";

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
  readonly items: ReadonlyArray<FirstRunSourceItem>;
}

const TILE_TITLES: Readonly<Record<ConfiguredSourceId, string>> = {
  mail: "Mail",
  teams: "Teams",
  calendar: "Calendar",
  notes: "Notes",
  reminders: "Reminders",
  slack: "Slack",
};

const SOURCE_ORDER: ReadonlyArray<ConfiguredSourceId> = [
  "mail",
  "teams",
  "calendar",
  "notes",
  "reminders",
  "slack",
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

function buildMailTile(
  source: SourceStatusSummary | undefined,
  accounts: ReadonlyArray<AccountSummary>,
  permissions: SystemPermissionsState,
): FirstRunTileData {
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
  const isOn = items.some((item) => item.isOn);
  const staticLabel =
    permissions.fullDiskAccess === "denied"
      ? "Full Disk Access off"
      : (source?.summary ?? "No accounts");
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

function buildPartTile(args: {
  readonly id: "notes" | "reminders";
  readonly source: SourceStatusSummary | undefined;
  readonly parts: ReadonlyArray<SourcePartView> | undefined;
  readonly permissions: SystemPermissionsState;
}): FirstRunTileData {
  const { id, source, parts = [], permissions } = args;
  const singular = id === "notes" ? "folder" : "list";
  const plural = id === "notes" ? "folders" : "lists";
  const items: Array<FirstRunSourceItem> = parts.map((part) => ({
    id: part.id,
    name: part.name,
    note: part.note,
    isOn: part.isOn,
  }));
  const isSourceOn = source?.state === "on";
  const isOn = isSourceOn && (items.length === 0 ? source.configured : items.some((p) => p.isOn));
  const staticLabel =
    permissions.fullDiskAccess === "denied"
      ? "Full Disk Access off"
      : (source?.summary ?? (id === "notes" ? "No notes found" : "No lists found"));
  return {
    id,
    title: TILE_TITLES[id],
    isOn,
    isSignedOut: false,
    countLabel: items.length > 0 ? formatCountLabel(items, singular, plural) : undefined,
    staticLabel,
    items,
  };
}

function buildChatTile(args: {
  readonly id: "teams" | "slack";
  readonly source: SourceStatusSummary | undefined;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly isSigningIn: boolean;
}): FirstRunTileData {
  const { id, source, accounts, isSigningIn } = args;
  const chatAccounts = accounts.filter(
    (account) => account.source === id && !isPlaceholderAccount(account.id),
  );
  if (chatAccounts.length === 0 || source?.state === "signed_out") {
    return {
      id,
      title: TILE_TITLES[id],
      isOn: false,
      isSignedOut: true,
      staticLabel: isSigningIn ? "Signing in" : "Sign in to add",
      items: [],
    };
  }
  if (chatAccounts.length === 1) {
    const [only] = chatAccounts;
    return {
      id,
      title: TILE_TITLES[id],
      isOn: only?.enabled === true,
      isSignedOut: false,
      staticLabel: only?.label || only?.displayName || TILE_TITLES[id],
      items: [],
    };
  }
  const items: Array<FirstRunSourceItem> = chatAccounts.map((account) => ({
    id: account.id,
    name: account.label || account.displayName,
    note: account.address !== (account.label || account.displayName) ? account.address : undefined,
    isOn: account.enabled,
  }));
  return {
    id,
    title: TILE_TITLES[id],
    isOn: items.some((item) => item.isOn),
    isSignedOut: false,
    countLabel: formatCountLabel(items, "workspace", "workspaces"),
    staticLabel: source?.summary ?? "",
    items,
  };
}

/** Builds the six source tiles shown in onboarding from live workspace accounts and parts. */
export function buildFirstRunTiles(args: {
  readonly sources: ReadonlyArray<SourceStatusSummary>;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly permissions: SystemPermissionsState;
  readonly notesParts: ReadonlyArray<SourcePartView> | undefined;
  readonly remindersParts: ReadonlyArray<SourcePartView> | undefined;
  readonly signingInTeams: boolean;
  readonly signingInSlack: boolean;
}): Array<FirstRunTileData> {
  const byId = new Map(args.sources.map((source) => [source.id, source]));
  return SOURCE_ORDER.map((id) => {
    const source = byId.get(id);
    if (id === "mail") return buildMailTile(source, args.accounts, args.permissions);
    if (id === "calendar") return buildCalendarTile(source, args.accounts, args.permissions);
    if (id === "notes") {
      return buildPartTile({ id, source, parts: args.notesParts, permissions: args.permissions });
    }
    if (id === "reminders") {
      return buildPartTile({
        id,
        source,
        parts: args.remindersParts,
        permissions: args.permissions,
      });
    }
    return buildChatTile({
      id,
      source,
      accounts: args.accounts,
      isSigningIn: id === "teams" ? args.signingInTeams : args.signingInSlack,
    });
  });
}
