// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import * as Electron from "electron";

import { unwrapLink } from "@airdust/shared/calendarLinks";

import { askForDevices } from "./mediaAccess.ts";

export type CallApp = "teams" | "slack";

interface CallSite {
  /** Where calls run. Only these get the camera, the microphone and the screen. */
  readonly callHosts: ReadonlySet<string>;
  /** Where the person signs in. */
  readonly isSignInHost: (host: string) => boolean;
}

const MICROSOFT_SIGN_IN_HOSTS = new Set([
  "login.microsoftonline.com",
  "login.microsoft.com",
  "login.live.com",
  "account.live.com",
  "mysignins.microsoft.com",
]);

const CALL_SITES: Readonly<Record<CallApp, CallSite>> = {
  teams: {
    callHosts: new Set(["teams.microsoft.com", "teams.cloud.microsoft", "teams.live.com"]),
    isSignInHost: (host) => MICROSOFT_SIGN_IN_HOSTS.has(host),
  },
  slack: {
    callHosts: new Set(["app.slack.com"]),
    isSignInHost: (host) => host === "slack.com" || host.endsWith(".slack.com"),
  },
};

const PAGE_PERMISSIONS = new Set([
  "clipboard-sanitized-write",
  "display-capture",
  "fullscreen",
  "screen-wake-lock",
  "speaker-selection",
]);

function parseSecureUrl(address: string): URL | undefined {
  const url = URL.canParse(address) ? new URL(address) : undefined;
  return url?.protocol === "https:" ? url : undefined;
}

/** Whether a page is the web client itself, and not its sign-in. */
export function isCallPage(app: CallApp, address: string): boolean {
  const url = parseSecureUrl(address);
  return url !== undefined && CALL_SITES[app].callHosts.has(url.host);
}

/** Whether a page belongs to the official web client of Teams or Slack, or to its sign-in. */
export function isOnCallSite(app: CallApp, address: string): boolean {
  const url = parseSecureUrl(address);
  if (url === undefined) return false;
  return CALL_SITES[app].callHosts.has(url.host) || CALL_SITES[app].isSignInHost(url.host);
}

/**
 * Turns a call link into the address of the official web client. For Teams this is the address its
 * own page "Join your meeting" gives the browser, so that page does not come first. Nothing for a
 * link that is not a call of Teams or Slack.
 *
 * A link a mail filter wrapped is unwrapped, as it leads nowhere but to the web client itself.
 * Every other link keeps its wrapper, so the check of the sender's company still runs in the
 * browser.
 */
export function findWebCall(
  link: string,
): { readonly app: CallApp; readonly address: string } | undefined {
  const url = parseSecureUrl(unwrapLink(link));
  if (url === undefined) return undefined;
  if (CALL_SITES.slack.callHosts.has(url.host)) {
    return url.pathname.startsWith("/huddle/") ? { app: "slack", address: url.href } : undefined;
  }
  if (!CALL_SITES.teams.callHosts.has(url.host)) return undefined;
  const isLauncherLink = /^\/(?:l|meet)\//.test(url.pathname);
  const address = isLauncherLink
    ? `${url.origin}/_#${url.pathname}${url.search}${url.hash}`
    : url.href;
  return { app: "teams", address };
}

/** Both refuse browsers they do not know by name, although this is the Chromium they support. */
function removeAppNames(userAgent: string): string {
  return userAgent.replaceAll(/ (?!AppleWebKit\/|Chrome\/|Safari\/)[^\s/()]+\/\S+/g, "");
}

/**
 * The storage of the official web client for one sign-in, apart from Airdust and from every other
 * sign-in. `signIn` is the address of a Teams account, or the id of a Slack account.
 */
export function openCallSession(app: CallApp, signIn: string): Electron.Session {
  const key = NodeCrypto.createHash("sha256").update(signIn.toLowerCase()).digest("hex");
  const session = Electron.session.fromPartition(`persist:${app}-web-${key.slice(0, 16)}`);
  session.setUserAgent(removeAppNames(session.getUserAgent()));
  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    const asker = details.isMainFrame ? contents.mainFrame.origin : details.requestingUrl;
    const isAllowed = isCallPage(app, asker);
    if (!isAllowed || permission !== "media") {
      callback(isAllowed && PAGE_PERMISSIONS.has(permission));
      return;
    }
    const { mediaTypes = [] } = details as Electron.MediaAccessPermissionRequest;
    void askForDevices(mediaTypes).then(callback, () => callback(false));
  });
  session.setPermissionCheckHandler((_contents, permission, origin) => {
    return isCallPage(app, origin) && (permission === "media" || PAGE_PERMISSIONS.has(permission));
  });
  session.setDisplayMediaRequestHandler((_request, callback) => callback({}), {
    useSystemPicker: true,
  });
  return session;
}
