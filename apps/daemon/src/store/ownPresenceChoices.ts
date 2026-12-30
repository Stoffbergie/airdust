// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { OutOfOffice, OwnPresenceAccount, OwnStatus } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/knownFailure";

import {
  findMeetingEndMs,
  type OwnIdentity,
  type OwnPresenceState,
  readOwnPresenceState,
  saveOwnPresenceState,
  type StatusLine,
} from "./ownPresenceState.ts";
import { sqlAll } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

/** This file next to the store names the accounts, one on each line. Without it all this is off. */
const ACCOUNTS_FILE = "own-presence";
/** Names a day as `11 January`. */
const DAY_FORMAT = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long" });
/** Stands before what an account may or may not know, because it never answered. */
const UNSURE = "?";

export type ToldKind = "toldStatus" | "toldOutOfOffice";

export interface ShownAccount {
  readonly id: string;
  readonly source: OwnPresenceAccount["source"];
  readonly label: string;
  readonly address: string;
}

interface ChoicesOptions {
  readonly store: StoreDb;
  readonly mode: "live" | "local-fixtures";
  readonly nowMs: () => number;
}

/** Leaves out the accounts that know of this choice. Those that know an older one stay. */
function forgetTold(
  told: Readonly<Record<string, string>>,
  choice: OwnStatus | OutOfOffice | undefined,
) {
  const known = JSON.stringify(choice);
  return Object.fromEntries(Object.entries(told).filter(([, choiceTold]) => choiceTold !== known));
}

/** Names the person behind an account, who is the same in every layer of a company's Slack. */
function findPerson(accountId: string): string {
  return accountId.startsWith("slack:") ? accountId.slice(accountId.lastIndexOf(":")) : accountId;
}

/**
 * A large company has one Slack for all of it and workspaces inside that. The owner is the same
 * person in each, with one status, so they count as one account.
 */
function joinSlackLayers(accounts: ReadonlyArray<ShownAccount>): ReadonlyArray<ShownAccount> {
  const byPerson = new Map<string, ShownAccount>();
  for (const account of accounts) {
    const person = findPerson(account.id);
    const isWholeCompany = account.id.startsWith("slack:E");
    if (!byPerson.has(person) || !isWholeCompany) byPerson.set(person, account);
  }
  return [...byPerson.values()];
}

/** Keeps the accounts of one app together. */
function compareAccounts(one: ShownAccount, other: ShownAccount): number {
  return other.source.localeCompare(one.source) || one.label.localeCompare(other.label);
}

function toLetters(text: string): string {
  return text.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, "");
}

/**
 * Spells the name of an account as the company does. Without that it is named after its web
 * address, or after its workspace and that address. A company that goes by another name than its
 * official one keeps the first.
 */
function chooseLabel(label: string, name: string): string {
  const ownPart = label.replace(/ \([^()]*\)$/, "");
  return toLetters(ownPart) === toLetters(name) ? name : label;
}

function readTold(text: string | undefined): ReadonlyArray<StatusLine | OutOfOffice> {
  if (text === undefined) return [];
  return [JSON.parse(text.startsWith(UNSURE) ? text.slice(UNSURE.length) : text)].flat();
}

function readWantedIds(dataDir: string): ReadonlyArray<string> {
  try {
    return NodeFS.readFileSync(NodePath.join(dataDir, ACCOUNTS_FILE), "utf8").split("\n");
  } catch {
    return [];
  }
}

/** What the owner chose to show, on which accounts, and what each of those was told. */
export class OwnPresenceChoices {
  private readonly options: ChoicesOptions;

  constructor(options: ChoicesOptions) {
    this.options = options;
  }

  listAccounts(): ReadonlyArray<ShownAccount> {
    const { store, mode } = this.options;
    const accounts = sqlAll<ShownAccount>(
      store.db,
      `SELECT id, source, COALESCE(NULLIF(label, ''), display_name) AS label, COALESCE(address, '') AS address
       FROM accounts WHERE source IN ('teams', 'slack') AND enabled = 1 AND id NOT LIKE '%:detected'`,
    );
    if (mode === "local-fixtures") return accounts.toSorted(compareAccounts);
    const wanted = readWantedIds(NodePath.dirname(store.dbPath));
    const { identities = {} } = readOwnPresenceState(store.db);
    return joinSlackLayers(accounts.filter(({ id }) => wanted.includes(id)))
      .map((account) => {
        const { name = "", address = account.address } = identities[account.id] ?? {};
        return { ...account, address, label: chooseLabel(account.label, name) };
      })
      .toSorted(compareAccounts);
  }

  /** Accounts that are not shown any more and still have something to take back. */
  listLeftIds(): ReadonlyArray<string> {
    const { toldStatus, toldOutOfOffice } = this.read();
    const shownPeople = new Set(this.listAccounts().map(({ id }) => findPerson(id)));
    const toldIds = new Set([...Object.keys(toldStatus), ...Object.keys(toldOutOfOffice)]);
    return [...toldIds].filter((id) => !shownPeople.has(findPerson(id)));
  }

  /** Reads what the owner chose. What ran out ended by itself on the accounts that knew of it. */
  read(): OwnPresenceState {
    const { store, nowMs } = this.options;
    const state = readOwnPresenceState(store.db);
    const { status, outOfOffice, toldStatus, toldOutOfOffice } = state;
    const isStatusOver = (status?.untilMs ?? Infinity) <= nowMs();
    const isBack = (outOfOffice?.backMs ?? Infinity) <= nowMs();
    return {
      ...state,
      status: isStatusOver ? undefined : status,
      toldStatus: isStatusOver ? forgetTold(toldStatus, status) : toldStatus,
      outOfOffice: isBack ? undefined : outOfOffice,
      toldOutOfOffice: isBack ? forgetTold(toldOutOfOffice, outOfOffice) : toldOutOfOffice,
    };
  }

  change(change: Partial<OwnPresenceState>): void {
    saveOwnPresenceState(this.options.store.db, { ...this.read(), ...change });
  }

  /** Whether the owner is out of office now on this account. */
  isAway(accountId: string, { outOfOffice }: OwnPresenceState): boolean {
    return (
      outOfOffice !== undefined &&
      outOfOffice.fromMs <= this.options.nowMs() &&
      outOfOffice.accountIds.some((id) => findPerson(id) === findPerson(accountId))
    );
  }

  isUntold(account: ShownAccount, state: OwnPresenceState): boolean {
    const { id } = account;
    const status = JSON.stringify(this.findWantedStatus(account, state));
    const away = JSON.stringify(this.findWantedAway(account, state));
    return state.toldStatus[id] !== status || state.toldOutOfOffice[id] !== away;
  }

  /** The replies to plan, which only Teams can. */
  findWantedAway(
    { id, source }: ShownAccount,
    { outOfOffice }: OwnPresenceState,
  ): OutOfOffice | undefined {
    const isPicked = source === "teams" && outOfOffice?.accountIds.includes(id) === true;
    return isPicked ? outOfOffice : undefined;
  }

  /**
   * The status an account should show. Teams knows by itself when the owner is away or in a
   * meeting. In Slack only the status can say so, and only one of them at a time.
   */
  findWantedStatus(account: ShownAccount, state: OwnPresenceState): StatusLine | undefined {
    const { status, outOfOffice } = state;
    if (account.source === "teams") return status;
    if (outOfOffice === undefined || !this.isAway(account.id, state)) {
      return status ?? this.findMeeting(account);
    }
    const { backMs, message } = outOfOffice;
    const text = `Out of office until ${DAY_FORMAT.format(backMs)}`;
    const line = status ?? { emoji: "🌴", text, untilMs: backMs };
    return this.canReply() ? { ...line, reply: message } : line;
  }

  findMeeting({ address }: ShownAccount): StatusLine | undefined {
    const { store, nowMs } = this.options;
    const untilMs = findMeetingEndMs(store.db, address, nowMs());
    if (untilMs === undefined) return undefined;
    return { emoji: "📅", text: "In a meeting", untilMs, isMeeting: true };
  }

  noteIdentity(accountId: string, identity: OwnIdentity): void {
    this.change({ identities: { ...this.read().identities, [accountId]: identity } });
  }

  /** Replies to others are messages, which only go out when sending is on. */
  canReply(): boolean {
    return this.options.mode === "local-fixtures" || this.options.store.allowSend;
  }

  requireReplies(): void {
    if (!this.canReply()) throw new KnownFailure("Turn on sending first");
  }

  /** What an account was told last, and everything it may have been told since. */
  readToldStatus(accountId: string): ReadonlyArray<StatusLine> {
    return readTold(this.read().toldStatus[accountId]) as ReadonlyArray<StatusLine>;
  }

  /**
   * Tells an account something, and remembers what it knows. A choice counts as unsure until the
   * account answers, so that clearing it later also takes back what may have arrived.
   */
  async tell(
    told: { readonly kind: ToldKind; readonly accountId: string },
    wanted: StatusLine | OutOfOffice | undefined,
    send: () => Promise<boolean>,
  ): Promise<void> {
    const text = JSON.stringify(wanted);
    const before = readTold(this.read()[told.kind][told.accountId]);
    if (wanted !== undefined) this.noteTold(told, UNSURE + JSON.stringify([...before, wanted]));
    const isShown = await send();
    this.noteTold(told, isShown ? text : undefined);
  }

  /** The time away that an account knows of for certain. */
  readToldAway(accountId: string): OutOfOffice | undefined {
    const text = this.read().toldOutOfOffice[accountId];
    if (text === undefined || text.startsWith(UNSURE)) return undefined;
    return JSON.parse(text) as OutOfOffice;
  }

  private noteTold(
    { kind, accountId }: { readonly kind: ToldKind; readonly accountId: string },
    text: string | undefined,
  ): void {
    const { [accountId]: _known, ...others } = this.read()[kind];
    this.change({ [kind]: text === undefined ? others : { ...others, [accountId]: text } });
  }
}
