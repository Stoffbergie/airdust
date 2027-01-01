// @effect-diagnostics globalFetch:off
import * as Schema from "effect/Schema";

import { asRecord, asRecords, asString } from "../../../formats/jsonValue.ts";
import { parseRetryAfterMs } from "../../chat/sync/httpRetryAfter.ts";
import type { FileToSend } from "../../outbox/outgoingFiles.ts";
import type { SharePointOwner, SharePointSignIn } from "../signIn/sharePointSignIn.ts";
import { forgetSharePointSignIn, listSharePointSignIns } from "../signIn/tokenStore.ts";
import { TEAMS_USER_AGENT, type TeamsApiDeps } from "../teamsApi.ts";

const REQUEST_TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 120_000;
/** Each person has their own OneDrive on this host of their company. */
const ONEDRIVE_HOST = /-my\.sharepoint\.com$/;
/** Where Teams itself puts the files of chats. */
const CHAT_FILES_FOLDER = "Microsoft Teams Chat Files";
const NOT_ALLOWED_IN_NAMES = /["*:<>?|]/g;
const NAMED_PEOPLE_LINK = 6;
const NAMED_PEOPLE_SCOPE = 2;
const VIEW_ROLE = 1;

/** Why a file could not be put in OneDrive or shared from there. */
export class OneDriveError extends Schema.TaggedError<OneDriveError>()("OneDriveError", {
  operation: Schema.String,
  problem: Schema.Literals(["signed_out", "rate_limited", "refused", "not_shared"]),
  status: Schema.optional(Schema.Number),
  retryAfterMs: Schema.optional(Schema.Number),
}) {
  override get message(): string {
    return `OneDrive ${this.operation} failed (${this.problem}, HTTP ${String(this.status ?? "-")}).`;
  }
}

/** Hoisted schema guard for `OneDriveError`. */
export const isOneDriveError = Schema.is(OneDriveError);

/** The OneDrive of the person themselves, open for changes. */
export interface OneDrive {
  readonly siteUrl: string;
  /** Path of the folder that holds everything in it. */
  readonly rootPath: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly fetchImpl: typeof fetch;
}

/** A file in OneDrive, which only its owner can open until it is shared. */
export interface UploadedFile {
  readonly id: string;
  readonly name: string;
  readonly url: string;
}

/** Someone who gets to open a file: a person, or a team as a whole. */
export interface FileReceiver {
  /** How SharePoint looks them up. */
  readonly key: string;
  /** Their id in the company, or their address when they are from outside it. */
  readonly knownAs: ReadonlyArray<string>;
}

function readProblem(status: number): OneDriveError["problem"] {
  if (status === 401 || (status >= 300 && status < 400)) return "signed_out";
  return status === 429 ? "rate_limited" : "refused";
}

async function requireAnswer(
  operation: string,
  response: Response,
): Promise<Record<string, unknown>> {
  if (response.ok) return asRecord(await response.json());
  await response.body?.cancel();
  const { status } = response;
  process.stderr.write(`[airdustd] OneDrive ${operation} failed (HTTP ${String(status)})\n`);
  throw new OneDriveError({
    operation,
    problem: readProblem(status),
    status,
    retryAfterMs: parseRetryAfterMs(response),
  });
}

function quotePath(path: string): string {
  return encodeURIComponent(`'${path.replaceAll("'", "''")}'`);
}

async function post(
  drive: Pick<OneDrive, "siteUrl" | "headers" | "fetchImpl">,
  path: string,
  options: {
    readonly body?: string | Buffer<ArrayBuffer> | undefined;
    readonly timeoutMs?: number | undefined;
  } = {},
): Promise<Response> {
  const { body, timeoutMs = REQUEST_TIMEOUT_MS } = options;
  const contentType = typeof body === "string" ? "application/json" : "application/octet-stream";
  return drive.fetchImpl(`${drive.siteUrl}/_api/${path}`, {
    method: "POST",
    headers: { ...drive.headers, "Content-Type": contentType },
    ...(body !== undefined && { body }),
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
  });
}

async function openWith(signIn: SharePointSignIn, fetchImpl: typeof fetch): Promise<OneDrive> {
  const headers = {
    Accept: "application/json",
    Cookie: `${signIn.name}=${signIn.cookie}`,
    "User-Agent": TEAMS_USER_AGENT,
  };
  const found = await fetchImpl(`https://${signIn.host}/_api/v2.0/me/drive`, {
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const root = URL.parse(asString((await requireAnswer("lookup", found))["webUrl"]));
  if (root?.host !== signIn.host || root.protocol !== "https:") {
    throw new OneDriveError({ operation: "lookup", problem: "refused" });
  }
  const rootPath = decodeURIComponent(root.pathname).replace(/\/$/, "");
  const siteUrl = `${root.origin}${root.pathname.replace(/\/[^/]+\/?$/, "")}`;
  const context = await post({ siteUrl, headers, fetchImpl }, "contextinfo");
  const digest = asString((await requireAnswer("sign-in", context))["FormDigestValue"]);
  return { siteUrl, rootPath, fetchImpl, headers: { ...headers, "X-RequestDigest": digest } };
}

/** Opens the person's own OneDrive with the sign-in the Teams app has for it. */
export async function openOneDrive(
  person: SharePointOwner,
  deps?: TeamsApiDeps,
): Promise<OneDrive> {
  const signIns = listSharePointSignIns(person, deps?.tokenStoreDeps);
  for (const signIn of signIns.filter(({ host }) => ONEDRIVE_HOST.test(host))) {
    try {
      return await openWith(signIn, deps?.fetchImpl ?? fetch);
    } catch (error) {
      if (!isOneDriveError(error) || error.problem !== "signed_out") throw error;
      forgetSharePointSignIn(signIn);
    }
  }
  throw new OneDriveError({ operation: "sign-in", problem: "signed_out" });
}

function toOneDriveName(name: string): string {
  const allowed = name.replace(NOT_ALLOWED_IN_NAMES, "_").replace(/^~\$/, "_");
  return allowed.replace(/[. ]+$/, "") || "attachment";
}

/** Puts a file where Teams keeps those of chats. One with the same name stays as it is. */
export async function uploadToOneDrive(drive: OneDrive, file: FileToSend): Promise<UploadedFile> {
  const operation = "upload";
  const folder = `${drive.rootPath}/${CHAT_FILES_FOLDER}`;
  const upload = () =>
    post(
      drive,
      `web/GetFolderByServerRelativePath(decodedurl=@folder)/Files/AddUsingPath(decodedurl=@name,overwrite=false,EnsureUniqueFileName=true)?@folder=${quotePath(folder)}&@name=${quotePath(toOneDriveName(file.name))}`,
      { body: Buffer.from(file.bytes), timeoutMs: UPLOAD_TIMEOUT_MS },
    );
  let response = await upload();
  if (response.status === 404) {
    await response.body?.cancel();
    const made = await post(drive, `web/Folders/AddUsingPath(decodedurl=${quotePath(folder)})`);
    await requireAnswer("folder", made);
    response = await upload();
  }
  const stored = await requireAnswer(operation, response);
  const id = asString(stored["UniqueId"]);
  const path = asString(stored["ServerRelativeUrl"]);
  if (!/^[\da-f-]{36}$/i.test(id) || !path.startsWith(`${folder}/`)) {
    throw new OneDriveError({ operation, problem: "refused" });
  }
  const url = new URL(drive.siteUrl).origin + path.split("/").map(encodeURIComponent).join("/");
  return { id, name: asString(stored["Name"]), url };
}

/** Lists by which ids and addresses SharePoint knows who a link was made for. */
function listInvited(link: Record<string, unknown>): ReadonlySet<string> {
  const invited = asRecords(link["Invitations"]).map(({ invitee }) => asRecord(invitee));
  return new Set(
    invited.flatMap((person) => {
      const login = asString(person["loginName"]).split("|").at(-1) ?? "";
      const names = [person["directoryObjectId"], person["email"], person["userPrincipalName"]];
      return [login, ...names.map(asString)].filter(Boolean).map((name) => name.toLowerCase());
    }),
  );
}

/**
 * Lets these people, and nobody else, open a file, and returns the link for them. SharePoint tells
 * nobody about it. Fails unless SharePoint says that every one of them has access.
 */
export async function shareFromOneDrive(
  drive: OneDrive,
  file: UploadedFile,
  receivers: ReadonlyArray<FileReceiver>,
): Promise<{ readonly url: string; readonly id: string }> {
  const operation = "sharing";
  const request = {
    createLink: true,
    settings: {
      linkKind: NAMED_PEOPLE_LINK,
      scope: NAMED_PEOPLE_SCOPE,
      role: VIEW_ROLE,
      allowAnonymousAccess: false,
      restrictShareMembership: true,
    },
    peoplePickerInput: JSON.stringify(receivers.map(({ key }) => ({ Key: key }))),
  };
  const response = await post(drive, `web/GetFileById('${file.id}')/ListItemAllFields/ShareLink`, {
    body: JSON.stringify({ request }),
  });
  if (response.status === 400 || response.status === 403 || response.status === 500) {
    await response.body?.cancel();
    throw new OneDriveError({ operation, problem: "not_shared", status: response.status });
  }
  const link = asRecord((await requireAnswer(operation, response))["sharingLinkInfo"]);
  const invited = listInvited(link);
  const url = URL.parse(asString(link["Url"]));
  const isForAll = receivers.every(({ knownAs }) => knownAs.some((name) => invited.has(name)));
  const isForOthers =
    link["AllowsAnonymousAccess"] !== false || link["Scope"] !== request.settings.scope;
  if (url?.host !== new URL(drive.siteUrl).host || !isForAll || isForOthers) {
    throw new OneDriveError({ operation, problem: "not_shared" });
  }
  return { url: `${url.origin}${url.pathname}`, id: asString(link["ShareId"]) };
}

/** Moves a file to the recycle bin of OneDrive, which ends the access others had. */
export async function removeFromOneDrive(drive: OneDrive, file: UploadedFile): Promise<void> {
  const operation = "removal";
  const response = await post(drive, `web/GetFileById('${file.id}')/recycle()`);
  await requireAnswer(operation, response);
}
