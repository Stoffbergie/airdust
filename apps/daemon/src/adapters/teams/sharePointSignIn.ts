import {
  type ChromiumCookieKeys,
  type ChromiumCookieRow,
  decryptChromiumCookieValue,
} from "./tokenCrypto.ts";

const COOKIE_NAME = "FedAuth";
const SHAREPOINT_HOST = /^[a-z0-9-]+\.sharepoint\.com$/;
/** It always starts with the same bytes. Chromium puts a hash of the host before it. */
const COOKIE_VALUE = /77u\/PD94[A-Za-z0-9+/]+={0,2}$/;

/** A sign-in SharePoint gave the Teams app for one of its hosts (kept strictly in memory). */
export interface SharePointSignIn {
  readonly host: string;
  readonly cookie: string;
  /** What SharePoint wrote down in it about whose it is. */
  readonly owner: string;
}

/** The Teams account a sign-in has to belong to. */
export interface SharePointOwner {
  readonly tenantId: string;
  readonly upn: string;
}

/** Whether this is a host of SharePoint itself, where one company keeps its files. */
export function isSharePointHost(host: string): boolean {
  return SHAREPOINT_HOST.test(host);
}

function readSignIn(
  row: ChromiumCookieRow,
  keys: ChromiumCookieKeys,
): SharePointSignIn | undefined {
  if (row.name !== COOKIE_NAME || !isSharePointHost(row.host_key)) return undefined;
  try {
    const value = decryptChromiumCookieValue(Buffer.from(row.encrypted_value), keys);
    const [cookie] = COOKIE_VALUE.exec(value) ?? [];
    if (cookie === undefined) return undefined;
    const owner = Buffer.from(cookie, "base64").toString("utf8").toLowerCase();
    return { host: row.host_key, cookie, owner };
  } catch {
    return undefined;
  }
}

/** Reads the SharePoint sign-ins among the cookies of the Teams app. */
export function extractSharePointSignIns(
  rows: ReadonlyArray<ChromiumCookieRow>,
  keys: ChromiumCookieKeys,
): ReadonlyArray<SharePointSignIn> {
  return rows.flatMap((row) => readSignIn(row, keys) ?? []);
}

/** Whether a sign-in is for this company or this person, and not for another account. */
export function isSignInOf({ owner }: SharePointSignIn, account: SharePointOwner): boolean {
  const isOfCompany = owner.includes(account.tenantId.toLowerCase());
  return isOfCompany || owner.includes(`|${account.upn.toLowerCase()},`);
}
