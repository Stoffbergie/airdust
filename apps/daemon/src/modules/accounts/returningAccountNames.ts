import { sqlAll } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { updateAccountSettings } from "./store/AccountSettingsMutation.ts";

type NamedSource = "mail" | "calendar";

interface NamedAccount {
  readonly id: string;
  /** The name the owner chose in Airdust, or an empty string. */
  readonly chosen_name: string;
  /** The address Mail gives this account, which stays when macOS gives it a new id. */
  readonly address: string | null;
}

function readAccounts(store: StoreDb, source: NamedSource): Array<NamedAccount> {
  return sqlAll<NamedAccount>(
    store.db,
    `SELECT id,
            CASE WHEN label IN (address, display_name) THEN '' ELSE label END AS chosen_name,
            CASE WHEN source = 'mail' AND address LIKE '%_@_%._%' AND address NOT LIKE '% %'
                      AND json_extract(meta_json, '$.isAddressGuessed') = 0
                 THEN lower(address) END AS address
     FROM accounts WHERE source = ?`,
    source,
  );
}

function rememberRemoved(
  store: StoreDb,
  source: NamedSource,
  removed: ReadonlyArray<NamedAccount>,
): void {
  const remember = store.db.prepare(
    `INSERT OR REPLACE INTO removed_accounts(id, source, chosen_name, address) VALUES (?, ?, ?, ?)`,
  );
  for (const account of removed) {
    remember.run(account.id, source, account.chosen_name, account.address);
  }
}

/**
 * The same id always wins. A new id counts only when one removed and one present account fit, and
 * the address of every removed account that is still gone is known, as any other could fit too.
 */
function findRemoved(
  account: NamedAccount,
  removed: ReadonlyArray<NamedAccount>,
  present: ReadonlyArray<NamedAccount>,
): NamedAccount | undefined {
  const sameId = removed.find(({ id }) => id === account.id);
  if (sameId !== undefined || account.address === null) return sameId;
  const hasSameAddress = ({ address }: NamedAccount) => address === account.address;
  const isGone = ({ id }: NamedAccount) => !present.some((other) => other.id === id);
  const gone = removed.filter(isGone);
  if (gone.some(({ address }) => address === null)) return undefined;
  const matches = gone.filter(hasSameAddress);
  return matches.length === 1 && present.filter(hasSameAddress).length === 1
    ? matches[0]
    : undefined;
}

/**
 * Stores the accounts that are on this Mac now, and keeps the names the owner chose for those that
 * have left. An account that comes back gets its name again in the same step. When it is unclear
 * which account came back, it keeps the name macOS gives it.
 */
export function storeAccountsWithNames(
  store: StoreDb,
  source: NamedSource,
  options: { readonly presentIds: ReadonlySet<string>; readonly storeAccounts: () => void },
): void {
  const { presentIds, storeAccounts } = options;
  const before = readAccounts(store, source);
  rememberRemoved(
    store,
    source,
    before.filter(({ id }) => !presentIds.has(id)),
  );
  storeAccounts();
  const knownIds = new Set(before.map(({ id }) => id));
  const present = readAccounts(store, source).filter(({ id }) => presentIds.has(id));
  const removed = sqlAll<NamedAccount>(
    store.db,
    `SELECT id, chosen_name, address FROM removed_accounts WHERE source = ?`,
    source,
  );
  const forget = store.db.prepare(`DELETE FROM removed_accounts WHERE id = ?`);
  for (const account of present) {
    if (knownIds.has(account.id)) continue;
    const returned = findRemoved(account, removed, present);
    if (returned === undefined) continue;
    if (returned.chosen_name !== "") {
      updateAccountSettings(store, { accountId: account.id, label: returned.chosen_name });
    }
    forget.run(returned.id);
  }
}
