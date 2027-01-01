import type { MailProvider } from "@airdust/contracts";

import { type CatalogMailbox, isGmailAccount } from "../folders/mailboxCatalog.ts";

const PROVIDER_BY_ACCOUNT_TYPE: Readonly<Record<string, MailProvider>> = {
  "com.apple.account.AppleAccount": "icloud",
  "com.apple.account.Google": "google",
  "com.apple.account.Exchange": "microsoft",
  "com.apple.account.Hotmail": "microsoft",
  "com.apple.account.Yahoo": "yahoo",
};

const PROVIDER_BY_DOMAIN: Readonly<Record<string, MailProvider>> = {
  "gmail.com": "google",
  "googlemail.com": "google",
  "icloud.com": "icloud",
  "me.com": "icloud",
  "mac.com": "icloud",
  "outlook.com": "microsoft",
  "hotmail.com": "microsoft",
  "live.com": "microsoft",
  "msn.com": "microsoft",
  "yahoo.com": "yahoo",
};

/** Finds who runs an account from the kind of account macOS lists it as. */
export function findProviderByType(type: string | null): MailProvider | undefined {
  return PROVIDER_BY_ACCOUNT_TYPE[type ?? ""];
}

/** Finds who runs an account that macOS lists without a provider. */
export function findProviderByMailbox(account: {
  readonly mailboxes: ReadonlyArray<CatalogMailbox>;
  /** How Mail reaches the account, such as `imap` or `ews`. */
  readonly scheme: string;
  /** Nothing when the address is only a guess, which can be someone else's. */
  readonly ownAddress: string | undefined;
}): MailProvider | undefined {
  if (isGmailAccount(account.mailboxes)) return "google";
  if (account.scheme === "ews") return "microsoft";
  return PROVIDER_BY_DOMAIN[account.ownAddress?.split("@")[1]?.toLowerCase() ?? ""];
}
