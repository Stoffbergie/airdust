// @effect-diagnostics globalFetch:off
import type { FileToSend } from "../../outbox/outgoingFiles.ts";
import { escapeHtml } from "../../outbox/writtenHtml.ts";
import { asRecord, asString } from "../jsonValue.ts";
import { renewTeamsSession, type TeamsApiDeps, type TeamsAuthSession } from "./teamsApi.ts";
import { assertTeamsResponse, pinnedTeamsFetch } from "./teamsHttp.ts";

const UPLOAD_TIMEOUT_MS = 120_000;
const PICTURE_TYPE = "http://schema.skype.com/AMSImage";
const PICTURE_MIME_TYPES = new Set(["image/gif", "image/jpeg", "image/png"]);

/**
 * Teams keeps pictures with the message. Any other file goes to SharePoint, which needs its own
 * sign-in.
 */
export function isTeamsPicture(file: { readonly mimeType: string }): boolean {
  return PICTURE_MIME_TYPES.has(file.mimeType);
}

async function sendPictureRequest(
  session: TeamsAuthSession,
  build: (current: TeamsAuthSession) => {
    readonly url: string;
    readonly init: RequestInit;
    readonly timeoutMs?: number | undefined;
  },
  deps?: TeamsApiDeps,
): Promise<{ readonly response: Response; readonly session: TeamsAuthSession }> {
  const fetchImpl = deps?.fetchImpl ?? fetch;
  const run = (current: TeamsAuthSession) => {
    const req = build(current);
    return pinnedTeamsFetch(req.url, req.init, fetchImpl, req.timeoutMs);
  };
  let current = session;
  let response = await run(current);
  if (response.status === 401) {
    current = await renewTeamsSession(current, deps);
    response = await run(current);
  }
  assertTeamsResponse("picture", response);
  return { response, session: current };
}

async function uploadOnePicture(
  session: TeamsAuthSession,
  conversationId: string,
  file: FileToSend,
  deps?: TeamsApiDeps,
): Promise<{ readonly id: string; readonly html: string; readonly session: TeamsAuthSession }> {
  const created = await sendPictureRequest(
    session,
    (auth) => ({
      url: `${auth.mediaService}/v1/objects`,
      init: {
        method: "POST",
        headers: {
          Authorization: `skype_token ${auth.skypeToken}`,
          "Content-Type": "application/json",
          "X-Client-Version": "0/0.0.0.0",
        },
        body: JSON.stringify({
          type: "pish/image",
          permissions: { [conversationId]: ["read"] },
          filename: file.name,
        }),
      },
    }),
    deps,
  );
  const id = asString(asRecord(await created.response.json())["id"]);
  if (id.length === 0) throw new Error("Teams did not say where the picture goes.");
  const uploaded = await sendPictureRequest(
    created.session,
    (auth) => ({
      url: `${auth.mediaService}/v1/objects/${encodeURIComponent(id)}/content/imgpsh`,
      init: {
        method: "PUT",
        headers: {
          Authorization: `skype_token ${auth.skypeToken}`,
          "Content-Type": file.mimeType,
        },
        body: Buffer.from(file.bytes),
      },
      timeoutMs: UPLOAD_TIMEOUT_MS,
    }),
    deps,
  );
  const url = `${uploaded.session.mediaService}/v1/objects/${encodeURIComponent(id)}`;
  const html = `<p><img itemtype="${PICTURE_TYPE}" src="${escapeHtml(url)}/views/imgo" alt="${escapeHtml(file.name)}" itemid="${escapeHtml(id)}"></p>`;
  return { id, html, session: uploaded.session };
}

/**
 * Stores pictures where Teams keeps those of a conversation. Nobody sees them until a message names
 * them, so a failure here never leaves a message behind.
 */
export async function uploadTeamsPictures(
  session: TeamsAuthSession,
  conversationId: string,
  files: ReadonlyArray<FileToSend>,
  deps?: TeamsApiDeps,
): Promise<{
  readonly ids: ReadonlyArray<string>;
  /** How a message shows each one, by the id of the file. */
  readonly htmlByFileId: ReadonlyMap<string, string>;
  readonly session: TeamsAuthSession;
}> {
  let current = session;
  const ids: Array<string> = [];
  const htmlByFileId = new Map<string, string>();
  for (const file of files) {
    const uploaded = await uploadOnePicture(current, conversationId, file, deps);
    current = uploaded.session;
    ids.push(uploaded.id);
    htmlByFileId.set(file.id, uploaded.html);
  }
  return { ids, htmlByFileId, session: current };
}
