// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { OutOfOffice, OwnPresenceAccount, OwnStatus } from "@airdust/contracts";

import {
  findMeetingEndMs,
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

/**
 * A large company has one Slack for all of it and workspaces inside that. The owner is the same
 * person in each, with one status, so they count as one account.
 */
function joinSlackLayers(accounts: ReadonlyArray<ShownAccount>): ReadonlyArray<ShownAccount> {
  const byPerson = new Map<string, ShownAccount>();
  for (const account of accounts) {
    const [, teamId = "", userId = ""] = account.id.split(":");
    const person = account.source === "slack" ? userId : account.id;
    const known = byPerson.get(person);
    if (known === undefined) {
      byPerson.set(person, account);
      continue;
    }
    const kept = teamId.startsWith("E") ? known : account;
    byPerson.set(person, { ...kept, label: kept.label.replace(/ \([^()]*\)$/, "") });
  }
  return [...byPerson.values()];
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
       FROM accounts WHERE source IN ('teams', 'slack') AND enabled = 1 AND id NOT LIKE '%:detected'
       ORDER BY label, source DESC`,
    );
    if (mode === "local-fixtures") return accounts;
    const listPath = NodePath.join(NodePath.dirname(store.dbPath), ACCOUNTS_FILE);
    if (!NodeFS.existsSync(listPath)) return [];
    const wanted = NodeFS.readFileSync(listPath, "utf8").split("\n");
    const { addresses = {} } = readOwnPresenceState(store.db);
    const chosen = accounts.filter(({ id }) => wanted.includes(id));
    return joinSlackLayers(chosen).map((account) => ({
      ...account,
      address: addresses[account.id] ?? account.address,
    }));
  }

  /** Accounts that are not shown any more and still have something to take back. */
  listLeftIds(): ReadonlyArray<string> {
    const { toldStatus, toldOutOfOffice } = this.read();
    const shownIds = new Set(this.listAccounts().map(({ id }) => id));
    const toldIds = new Set([...Object.keys(toldStatus), ...Object.keys(toldOutOfOffice)]);
    return [...toldIds].filter((id) => !shownIds.has(id));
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
      outOfOffice.accountIds.includes(accountId)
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
    return this.options.store.allowSend ? { ...line, reply: message } : line;
  }

  findMeeting({ address }: ShownAccount): StatusLine | undefined {
    const { store, nowMs } = this.options;
    const untilMs = findMeetingEndMs(store.db, address, nowMs());
    if (untilMs === undefined) return undefined;
    return { emoji: "📅", text: "In a meeting", untilMs, isMeeting: true };
  }

  noteAddress(accountId: string, address: string): void {
    this.change({ addresses: { ...this.read().addresses, [accountId]: address } });
  }

  /** What an account was told last, also when it is not sure that it knows. */
  readToldStatus(accountId: string): StatusLine | undefined {
    const text = this.read().toldStatus[accountId];
    if (text === undefined) return undefined;
    return JSON.parse(text.replace(/^\?/, "")) as StatusLine;
  }

  /**
   * Tells an account something, and remembers what it knows. A choice counts as unsure until the
   * account answers, so that clearing it later also takes back what may have arrived.
   */
  async tell(
    told: { readonly kind: ToldKind; readonly accountId: string },
    wanted: StatusLine | OutOfOffice | undefined,
    send: () => Promise<void>,
  ): Promise<void> {
    const text = JSON.stringify(wanted);
    if (text !== undefined) this.noteTold(told, UNSURE + text);
    await send();
    this.noteTold(told, text);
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
