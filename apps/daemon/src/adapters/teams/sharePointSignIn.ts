import {
  type ChromiumCookieKeys,
  type ChromiumCookieRow,
  decryptChromiumCookieValue,
} from "./tokenCrypto.ts";

/** SharePoint gives the first to browsers and the second to its own apps. The first is preferred. */
const SIGN_IN_NAMES = ["FedAuth", "SPOIDCRL"];
const SHAREPOINT_HOST = /^[a-z0-9-]+\.sharepoint\.com$/;
/** It always starts with the same bytes. Chromium puts a hash of the host before it. */
const COOKIE_VALUE = /77u\/PD94[A-Za-z0-9+/]+={0,2}$/;

/** A sign-in SharePoint gave the Teams app for one of its hosts (kept strictly in memory). */
export interface SharePointSignIn {
  readonly host: string;
  readonly name: string;
  readonly cookie: string;
  /** What SharePoint wrote down in it about whose it is. */
  readonly owner: string;
}

/** The Teams account a sign-in has to belong to. */
export interface SharePointOwner {
  readonly accountId: string;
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
  const host = row.host_key.replace(/^\./, "");
  if (!SIGN_IN_NAMES.includes(row.name) || !isSharePointHost(host)) return undefined;
  try {
    const value = decryptChromiumCookieValue(Buffer.from(row.encrypted_value), keys);
    const [cookie] = COOKIE_VALUE.exec(value) ?? [];
    if (cookie === undefined) return undefined;
    const owner = Buffer.from(cookie, "base64").toString("utf8").toLowerCase();
    return { host, name: row.name, cookie, owner };
  } catch {
    return undefined;
  }
}

/** Reads the SharePoint sign-ins among the cookies of the Teams app, the preferred ones first. */
export function extractSharePointSignIns(
  rows: ReadonlyArray<ChromiumCookieRow>,
  keys: ChromiumCookieKeys,
): ReadonlyArray<SharePointSignIn> {
  const signIns = rows.flatMap((row) => readSignIn(row, keys) ?? []);
  return SIGN_IN_NAMES.flatMap((name) => signIns.filter((signIn) => signIn.name === name));
}

/** Whether a sign-in names this person, who has a longer name as a guest of another company. */
function isOfPerson({ owner }: SharePointSignIn, person: string): boolean {
  return owner.includes(`|${person},`) || owner.includes(`|${person.replace("@", "_")}#ext#@`);
}

/** Finds the one account a sign-in belongs to, or nothing when that is not certain. */
export function findSignInOwner(
  signIn: SharePointSignIn,
  accounts: ReadonlyArray<SharePointOwner>,
): SharePointOwner | undefined {
  const ofPerson = accounts.filter(({ upn }) => isOfPerson(signIn, upn.toLowerCase()));
  const ofCompany = ofPerson.filter(({ tenantId }) =>
    signIn.owner.includes(tenantId.toLowerCase()),
  );
  const [found, ...others] = ofCompany.length > 0 ? ofCompany : ofPerson;
  return others.length === 0 ? found : undefined;
}
