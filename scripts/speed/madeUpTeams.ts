// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";
import * as NodeTimersPromises from "node:timers/promises";

import type { TeamsApiDeps } from "../../apps/daemon/src/adapters/teams/teamsApi.ts";
import { deriveChromiumCookieKeys } from "../../apps/daemon/src/adapters/teams/tokenCrypto.ts";
import { unlockTeamsSession } from "../../apps/daemon/src/adapters/teams/tokenStore.ts";

const TENANT_ID = "tenant-made-up";
const PASSWORD = Buffer.from("made-up", "utf8");
const PAGE_SIZE = 100;
const MINUTE_MS = 60_000;
/** One group with a history. All other chats are with one person, who wrote once. */
const GROUP_ID = "19:plan@thread.v2";
/** The newest chat, which is the first one that a pass without news checks again. */
const GROUP_INDEX = 1;
const GROUP_MESSAGES = 50;
const GROUP_MEMBERS = 8;

/** A Teams that answers from memory and counts what it is asked. */
export interface MadeUpTeams {
  readonly deps: TeamsApiDeps;
  readonly traffic: { requests: number; bytes: number };
}

function userId(index: number): string {
  return `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

function toJwt(payload: object): string {
  const [header, body] = [{ alg: "none" }, payload].map((part) =>
    Buffer.from(JSON.stringify(part)).toString("base64url"),
  );
  return `${String(header)}.${String(body)}.signature`;
}

function writeSignIn(cookiesPath: string, nowMs: number): void {
  const token = toJwt({
    exp: Math.floor(nowMs / 1000) + 86_400,
    tid: TENANT_ID,
    oid: userId(0),
    upn: "dirk@tidewell.co",
    name: "Dirk Beukes",
  });
  const { v10 } = deriveChromiumCookieKeys(PASSWORD);
  const cipher = NodeCrypto.createCipheriv("aes-128-cbc", v10, Buffer.alloc(16, 0x20));
  const value = Buffer.concat([
    Buffer.from("v10"),
    cipher.update(`Bearer%3D${token}`, "utf8"),
    cipher.final(),
  ]);
  const cookies = new DatabaseSync(cookiesPath);
  cookies.exec(
    `CREATE TABLE cookies(host_key TEXT, name TEXT, encrypted_value BLOB, expires_utc INTEGER)`,
  );
  cookies
    .prepare(`INSERT INTO cookies VALUES ('teams.microsoft.com', 'authtoken', ?, 9999999999)`)
    .run(value);
  cookies.close();
}

function toMessage(person: number, sentAtMs: number) {
  return {
    id: String(sentAtMs),
    version: String(sentAtMs),
    messagetype: "RichText/Html",
    content: `<p>Message from person ${String(person)} about the plan</p>`,
    imdisplayname: `Person ${String(person)}`,
    from: `https://emea.ng.msg.teams.microsoft.com/v1/users/ME/contacts/8:orgid:${userId(person)}`,
    originalarrivaltime: new Date(sentAtMs).toISOString(),
  };
}

/** Every message of the group brings a file, as Teams keeps it in SharePoint. */
function listGroupMessages(nowMs: number) {
  return Array.from({ length: GROUP_MESSAGES }, (_, index) => ({
    ...toMessage((index % GROUP_MEMBERS) + 1, nowMs - (GROUP_INDEX + index) * MINUTE_MS),
    properties: {
      files: JSON.stringify([
        {
          fileName: `plan-${String(index)}.pdf`,
          objectUrl: `https://tidewell.sharepoint.com/plan-${String(index)}.pdf`,
        },
      ]),
    },
  }));
}

function toConversation(index: number, nowMs: number) {
  if (index !== GROUP_INDEX) {
    return {
      id: `19:${userId(index)}_${userId(0)}@unq.gbl.spaces`,
      threadProperties: { threadType: "chat", memberCount: 2 },
      lastMessage: toMessage(index, nowMs - index * MINUTE_MS),
    };
  }
  return {
    id: GROUP_ID,
    threadProperties: { threadType: "chat", topic: "Plan", memberCount: GROUP_MEMBERS + 1 },
    lastMessage: toMessage(1, nowMs - index * MINUTE_MS),
  };
}

function answer(url: URL, chatCount: number, nowMs: number): object {
  if (url.pathname.endsWith("/authz")) {
    return {
      tokens: { skypeToken: toJwt({ tid: TENANT_ID, skypeid: `orgid:${userId(0)}` }) },
      regionGtms: { chatService: "https://emea.ng.msg.teams.microsoft.com" },
    };
  }
  const path = decodeURIComponent(url.pathname);
  if (path.includes(GROUP_ID)) return { messages: listGroupMessages(nowMs) };
  const person = Number(/19:[0-9a-f-]+-(\d+)_/.exec(path)?.[1]);
  if (person > 0) return { messages: [toMessage(person, nowMs - person * MINUTE_MS)] };
  const first = Number(url.searchParams.get("first") ?? 1);
  const last = Math.min(first + PAGE_SIZE - 1, chatCount);
  const conversations = Array.from({ length: last - first + 1 }, (_, offset) =>
    toConversation(first + offset, nowMs),
  );
  if (last === chatCount) return { conversations };
  url.searchParams.set("first", String(last + 1));
  return { conversations, _metadata: { backwardLink: url.href } };
}

/** Signs in to a made-up Teams with this many chats. */
export async function signInToMadeUpTeams(
  homeDir: string,
  { chatCount, nowMs }: { readonly chatCount: number; readonly nowMs: number },
): Promise<MadeUpTeams> {
  const cookiesPath = NodePath.join(homeDir, "TeamsCookies");
  writeSignIn(cookiesPath, nowMs);
  const tokenStoreDeps = { cookiesPath, readSafeStoragePassword: () => Promise.resolve(PASSWORD) };
  const { ok } = await unlockTeamsSession(tokenStoreDeps);
  if (!ok) throw new Error("The made-up Teams sign-in could not be read");
  const traffic = { requests: 0, bytes: 0 };
  const fetchImpl: typeof fetch = async (input) => {
    await NodeTimersPromises.setImmediate();
    const url = new URL(input instanceof Request ? input.url : input);
    const body = JSON.stringify(answer(url, chatCount, nowMs));
    traffic.requests += 1;
    traffic.bytes += body.length;
    return new Response(body);
  };
  return { deps: { fetchImpl, tokenStoreDeps }, traffic };
}
