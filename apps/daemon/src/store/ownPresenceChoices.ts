// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { OutOfOffice, OwnStatus } from "@airdust/contracts";

import {
  type OwnPresenceState,
  readOwnPresenceState,
  saveOwnPresenceState,
} from "./ownPresenceState.ts";
import { sqlAll } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

/** This file next to the store names the accounts, one on each line. Without it all this is off. */
const ACCOUNTS_FILE = "own-presence";
/** Stands before what an account may or may not know, because it never answered. */
const UNSURE = "?";

export type ToldKind = "toldStatus" | "toldOutOfOffice";

export interface ShownAccount {
  readonly id: string;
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
      `SELECT id, COALESCE(NULLIF(label, ''), display_name) AS label, COALESCE(address, '') AS address
       FROM accounts WHERE source = 'teams' AND enabled = 1 AND id NOT LIKE '%:detected'
       ORDER BY label`,
    );
    if (mode === "local-fixtures") return accounts;
    const wanted = readWantedIds(NodePath.dirname(store.dbPath));
    return accounts.filter(({ id }) => wanted.includes(id));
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

  isUntold(kind: ToldKind, accountId: string, state: OwnPresenceState): boolean {
    const wanted = kind === "toldStatus" ? state.status : this.findWantedAway(accountId, state);
    return state[kind][accountId] !== JSON.stringify(wanted);
  }

  findWantedAway(accountId: string, { outOfOffice }: OwnPresenceState): OutOfOffice | undefined {
    return outOfOffice?.accountIds.includes(accountId) === true ? outOfOffice : undefined;
  }

  /**
   * Tells an account something, and remembers what it knows. A choice counts as unsure until the
   * account answers, so that clearing it later also takes back what may have arrived.
   */
  async tell(
    told: { readonly kind: ToldKind; readonly accountId: string },
    wanted: OwnStatus | OutOfOffice | undefined,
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
