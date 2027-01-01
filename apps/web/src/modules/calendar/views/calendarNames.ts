import type { AccountSummary } from "../../../workspace/workspaceTypes.ts";

type Accounts = ReadonlyArray<AccountSummary>;
type Provider = NonNullable<AccountSummary["mailProvider"]>;

/** What Apple Calendar calls an account when nobody gave it a name. */
const PROVIDER_BY_NAME: Readonly<Record<string, Provider>> = {
  exchange: "microsoft",
  google: "google",
  icloud: "icloud",
  yahoo: "yahoo",
};

function toKey(text: string): string {
  return text.trim().toLowerCase();
}

function findOnly(accounts: Accounts): AccountSummary | undefined {
  return accounts.length === 1 ? accounts[0] : undefined;
}

/**
 * Finds the mail account that each account in Apple Calendar belongs to, by its address. An
 * "Exchange" or "Google" belongs to a mail account of that company that is left: the one whose
 * address a calendar in it is called by, or else the only one.
 */
function linkMailAccounts(calendars: Accounts, mails: Accounts): Map<string, AccountSummary> {
  const sources = Map.groupBy(calendars, ({ label }) => label);
  const links = new Map<string, AccountSummary>();
  for (const source of sources.keys()) {
    if (!source.includes("@")) continue;
    const mail = findOnly(mails.filter(({ address }) => toKey(address) === toKey(source)));
    if (mail !== undefined) links.set(source, mail);
  }
  const linked = new Set(links.values());
  for (const [source, inSource] of sources) {
    const provider = PROVIDER_BY_NAME[toKey(source)];
    if (provider === undefined) continue;
    const left = mails.filter((mail) => mail.mailProvider === provider && !linked.has(mail));
    const titles = new Set(inSource.map(({ displayName }) => toKey(displayName)));
    const mail =
      findOnly(left.filter(({ address }) => titles.has(toKey(address)))) ?? findOnly(left);
    if (mail !== undefined) links.set(source, mail);
  }
  return links;
}

/**
 * Calls the accounts of Apple Calendar what the person calls their mail accounts, and so also the
 * calendar in them that has no name of its own. Two accounts with one name keep their addresses.
 */
export function nameCalendars(accounts: Accounts): Accounts {
  const mails = accounts.filter(({ source }) => source === "mail");
  const calendars = accounts.filter(({ source }) => source === "calendar");
  const links = linkMailAccounts(calendars, mails);
  return accounts.map((account) => {
    const mail = account.source === "calendar" ? links.get(account.label) : undefined;
    const name = mail?.label.trim() ?? "";
    const isShared = mails.some((other) => other !== mail && toKey(other.label) === toKey(name));
    if (mail === undefined || name === "" || isShared) return account;
    const isNameless = [account.label, mail.address].some(
      (text) => toKey(text) === toKey(account.displayName),
    );
    const isTaken = calendars.some(
      (other) =>
        other.id !== account.id &&
        other.label === account.label &&
        toKey(other.displayName) === toKey(name),
    );
    return {
      ...account,
      label: name,
      displayName: isNameless && !isTaken ? name : account.displayName,
    };
  });
}
