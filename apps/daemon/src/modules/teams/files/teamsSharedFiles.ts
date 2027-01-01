import type { FileToSend } from "../../outbox/outgoingFiles.ts";
import { formatTeamsAccountId } from "../signIn/tokenCrypto.ts";
import { ensureTeamsSession, type TeamsApiDeps, type TeamsAuthSession } from "../teamsApi.ts";
import {
  type OneDrive,
  openOneDrive,
  removeFromOneDrive,
  shareFromOneDrive,
  type UploadedFile,
  uploadToOneDrive,
} from "./oneDrive.ts";
import { findFileReceivers } from "./teamsFileReceivers.ts";

/** Files that a message can name, because the people who get it can open them. */
export interface SharedFiles {
  readonly cards: ReadonlyArray<Record<string, unknown>>;
  /** Still good to post with, however long the files took. */
  readonly session: TeamsAuthSession;
  /** Ends the access to them, when the message did not go. */
  readonly takeBack: () => Promise<void>;
}

/** Describes a file the way the Teams app does, so that it shows and opens like one from there. */
function toFileCard(
  { siteUrl }: OneDrive,
  { id, name, url }: UploadedFile,
  link: { readonly url: string; readonly id: string },
): Record<string, unknown> {
  const type = name.includes(".") ? (name.split(".").at(-1) ?? "").toLowerCase() : "";
  const baseUrl = `${siteUrl}/`;
  return {
    "@type": "http://schema.skype.com/File",
    version: 2,
    id,
    itemid: id,
    baseUrl,
    objectUrl: url,
    type,
    title: name,
    fileName: name,
    fileType: type,
    state: "active",
    providerData: "",
    permissionScope: "users",
    botFileProperties: {},
    fileInfo: {
      itemId: null,
      fileUrl: url,
      siteUrl: baseUrl,
      serverRelativeUrl: "",
      shareUrl: link.url,
      shareId: link.id,
    },
    fileChicletState: { serviceName: "p2p", state: "active" },
    filePreview: { previewUrl: "", previewHeight: 0, previewWidth: 0 },
    sharepointIds: { listItemUniqueId: id, siteUrl },
  };
}

/** A file that stays behind is one its owner can still find, so the message matters more. */
async function removeAll(drive: OneDrive, files: ReadonlyArray<UploadedFile>): Promise<void> {
  for (const file of files) await removeFromOneDrive(drive, file).catch(() => undefined);
}

/**
 * Puts files in the sender's OneDrive and lets the people in a conversation open them, as Teams
 * does. Either all of them end up shared with everyone there, or none stays.
 */
export async function shareTeamsFiles(
  session: TeamsAuthSession,
  conversationId: string,
  files: ReadonlyArray<FileToSend>,
  deps?: TeamsApiDeps,
): Promise<SharedFiles> {
  if (files.length === 0) return { cards: [], session, takeBack: () => Promise.resolve() };
  const { tenantId, oid, upn } = session;
  const person = { accountId: formatTeamsAccountId(tenantId, oid), tenantId, upn };
  const receivers = await findFileReceivers(session, conversationId, deps);
  const drive = await openOneDrive(person, deps);
  const uploaded: Array<UploadedFile> = [];
  const cards: Array<Record<string, unknown>> = [];
  try {
    for (const file of files) uploaded.push(await uploadToOneDrive(drive, file));
    for (const file of uploaded) {
      cards.push(toFileCard(drive, file, await shareFromOneDrive(drive, file, receivers)));
    }
    const current = await ensureTeamsSession(tenantId, oid, deps);
    return { cards, session: current, takeBack: () => removeAll(drive, uploaded) };
  } catch (error) {
    await removeAll(drive, uploaded);
    throw error;
  }
}
