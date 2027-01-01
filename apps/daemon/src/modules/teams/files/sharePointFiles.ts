// @effect-diagnostics globalFetch:off
import type { ChatFileRequest } from "../../chat/sync/chatDriver.ts";
import { FileRefusedError } from "../../chat/sync/chatProblem.ts";
import { type SharePointOwner } from "../signIn/sharePointSignIn.ts";
import { forgetSharePointSignIn, listSharePointSignIns } from "../signIn/tokenStore.ts";
import { TEAMS_USER_AGENT, type TeamsApiDeps } from "../teamsApi.ts";

const SIGN_IN_PAGE = /\/(?:_forms\/|_layouts\/15\/authenticate\.aspx)/i;
const REFUSAL_HEADER = "x-msdavext_error";
/** Says nothing about the file itself, just as an error of SharePoint does not. */
const BUSY_STATUSES = new Set([408, 429]);
/** Turns files into pictures and PDFs for SharePoint. Its addresses carry their own permission. */
const CONVERTER = ".svc.ms";

function findNextPlace(response: Response, url: string): URL | undefined {
  const isMoved = response.status >= 300 && response.status < 400;
  const location = isMoved ? response.headers.get("location") : null;
  return location === null ? undefined : (URL.parse(location, url) ?? undefined);
}

function isSignInRefused(response: Response, next: URL | undefined): boolean {
  if (next === undefined) return response.status === 401;
  return next.host === "login.microsoftonline.com" || SIGN_IN_PAGE.test(next.pathname);
}

/** SharePoint sends its own files, or passes on to where they are for a moment. */
function mayFollow(next: URL, host: string): boolean {
  return next.protocol === "https:" && (next.host === host || next.host.endsWith(CONVERTER));
}

/** A web page is an answer only when one was asked for. Otherwise it says what went wrong. */
function isAnswer(response: Response, { range, isWebPage }: ChatFileRequest): boolean {
  if (range !== undefined && response.status === 416) return true;
  const isPage = response.headers.get("content-type")?.startsWith("text/html") === true;
  return response.ok && (!isPage || isWebPage === true);
}

async function refuse(response: Response, host: string, next: URL | undefined): Promise<never> {
  await response.body?.cancel();
  const [code] = /^\d+/.exec(response.headers.get(REFUSAL_HEADER) ?? "") ?? [];
  const answer = `HTTP ${String(response.status)}${code === undefined ? "" : `, error ${code}`}`;
  const shortHost = `${host.slice(0, 2)}…(${String(host.length)})`;
  process.stderr.write(`[airdustd] ${shortHost} did not hand out a file (${answer})\n`);
  const message = "SharePoint did not hand out this file.";
  const isForbidden = next === undefined && response.status === 403;
  const isAccessGone = isForbidden || isSignInRefused(response, next);
  const isBusy = response.status >= 500 || BUSY_STATUSES.has(response.status);
  throw isBusy ? new Error(message) : new FileRefusedError({ message, isAccessGone });
}

/**
 * Asks SharePoint for a file of a message. The sign-in of the Teams app goes to its own host only.
 * Where SharePoint passes on to is asked without it, because that address has its own permission.
 * When SharePoint refuses the sign-in, the next one for the same host is tried, if there is one.
 */
export async function fetchSharePointFile(
  person: SharePointOwner,
  url: string,
  request: ChatFileRequest,
  deps?: TeamsApiDeps,
): Promise<Response> {
  const { range, signal } = request;
  const { host } = new URL(url);
  const findSignIn = () =>
    listSharePointSignIns(person, deps?.tokenStoreDeps).find((it) => it.host === host);
  const signIn = findSignIn();
  if (signIn === undefined)
    throw new FileRefusedError({
      message: "There is no sign-in for this SharePoint host.",
      isAccessGone: true,
    });
  const fetchImpl = deps?.fetchImpl ?? fetch;
  const headers = {
    "Accept-Encoding": "identity",
    "User-Agent": TEAMS_USER_AGENT,
    ...(range === undefined ? {} : { Range: range }),
  };
  const signedIn = { ...headers, Cookie: `${signIn.name}=${signIn.cookie}` };
  let response = await fetchImpl(url, { headers: signedIn, redirect: "manual", signal });
  const next = findNextPlace(response, url);
  if (isSignInRefused(response, next)) {
    forgetSharePointSignIn(signIn);
    if (findSignIn() === undefined) return refuse(response, host, next);
    await response.body?.cancel();
    return fetchSharePointFile(person, url, request, deps);
  }
  if (next !== undefined) {
    if (!mayFollow(next, host)) return refuse(response, host, next);
    await response.body?.cancel();
    response = await fetchImpl(next.href, { headers, redirect: "manual", signal });
  }
  if (isAnswer(response, request)) return response;
  return refuse(response, host, next);
}
