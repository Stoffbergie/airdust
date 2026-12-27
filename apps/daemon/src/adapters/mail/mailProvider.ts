import type { MailProvider } from "@airdust/contracts";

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

/** Only Gmail keeps its folders under a parent with this name. */
const GMAIL_FOLDER_RE = /^imap:\/\/[^/]+\/%5B(?:gmail|google%20mail)%5D/i;

/** Finds who runs an account from the kind of account macOS lists it as. */
export function findProviderByType(type: string | null): MailProvider | undefined {
  return PROVIDER_BY_ACCOUNT_TYPE[type ?? ""];
}

/** Finds who runs an account that macOS lists without a provider, from its folders and address. */
export function findProviderByMailbox(
  mailboxUrls: ReadonlyArray<string>,
  address: string,
): MailProvider | undefined {
  if (mailboxUrls.some((url) => GMAIL_FOLDER_RE.test(url))) return "google";
  if (mailboxUrls.some((url) => url.toLowerCase().startsWith("ews://"))) return "microsoft";
  return PROVIDER_BY_DOMAIN[address.split("@")[1]?.toLowerCase() ?? ""];
}
