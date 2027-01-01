const PERSONAL_MAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "proton.me",
  "protonmail.com",
  "yahoo.com",
  "fastmail.com",
]);

/** Whether an address is at a provider that anybody can have one at, and not at a company. */
export function isLikelyPersonalMailAddress(address: string): boolean {
  const domain = address.split("@")[1]?.toLowerCase() ?? "";
  return PERSONAL_MAIL_DOMAINS.has(domain);
}
