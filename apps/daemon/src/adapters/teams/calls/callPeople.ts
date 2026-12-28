import type { CallPersonView } from "@airdust/contracts";

import { asRecord, asRecords, asString } from "../../jsonValue.ts";

/** Someone Teams told about. Who left is kept, so that older news cannot bring them back. */
export interface CallMember {
  readonly presence: "here" | "waiting" | "gone";
  readonly version: number;
  /** Whether an organizer muted them, instead of they themselves. */
  readonly isMutedByOthers: boolean;
  /** Which change of their own state this is, counted by their side. */
  readonly stateNumber: number;
  readonly view: CallPersonView;
}

export type CallMembers = ReadonlyMap<string, CallMember>;

export interface CallMembersOptions {
  readonly selfId: string;
  readonly findPicture: (personId: string) => string | undefined;
}

type Endpoint = Record<string, unknown>;

const BOT_RE = /^28:/;

/** Someone who only looks at the screen before a meeting is not in it yet. */
function isInCall(endpoint: Endpoint): boolean {
  const properties = asRecord(asRecord(endpoint["endpointState"])["endpointProperties"]);
  return endpoint["call"] !== undefined && properties["preheatProperties"] !== 1;
}

function readPresence(
  entry: Record<string, unknown>,
  before: CallMember | undefined,
): CallMember["presence"] {
  if (entry["state"] === "inactive") return "gone";
  if (entry["endpoints"] === undefined) return before?.presence ?? "here";
  const endpoints = Object.values(asRecord(entry["endpoints"])).map(asRecord);
  if (endpoints.some(isInCall)) return "here";
  return endpoints.some((endpoint) => endpoint["lobby"] !== undefined) ? "waiting" : "gone";
}

function listSounds(endpoint: Endpoint): ReadonlyArray<Record<string, unknown>> {
  const streams = asRecords(asRecord(endpoint["call"])["mediaStreams"]);
  return streams.filter((stream) => stream["type"] === "audio");
}

function isMutedByOthers(endpoint: Endpoint): boolean {
  return listSounds(endpoint).some((stream) => stream["serverMuted"] === true);
}

function isMuted(endpoint: Endpoint): boolean {
  const state = asRecord(asRecord(endpoint["endpointState"])["state"]);
  return state["isMuted"] === true || isMutedByOthers(endpoint);
}

function readStateNumber(endpoint: Endpoint): number {
  return Number(asRecord(endpoint["endpointState"])["endpointStateSequenceNumber"] ?? 0);
}

function readMember(
  id: string,
  entry: Record<string, unknown>,
  before: CallMember | undefined,
  { selfId, findPicture }: CallMembersOptions,
): CallMember {
  const endpoints = Object.values(asRecord(entry["endpoints"])).map(asRecord).filter(isInCall);
  const isKnown = entry["endpoints"] === undefined && before !== undefined;
  const view = {
    id,
    name: asString(asRecord(entry["details"])["displayName"]) || before?.view.name || "Someone",
    isSelf: id.toLowerCase() === selfId.toLowerCase(),
    avatarUrl: before === undefined ? findPicture(id) : before.view.avatarUrl,
    isMuted: endpoints.length > 0 && endpoints.every(isMuted),
    soundIds: endpoints.flatMap(listSounds).map((stream) => Number(stream["sourceId"])),
  };
  return {
    presence: readPresence(entry, before),
    version: Number(entry["version"] ?? 0),
    isMutedByOthers: isKnown ? before.isMutedByOthers : endpoints.some(isMutedByOthers),
    stateNumber: isKnown ? before.stateNumber : Math.max(0, ...endpoints.map(readStateNumber)),
    view: isKnown ? { ...before.view, name: view.name } : view,
  };
}

/** Works the news of Teams into who was known. It only names who came, changed or left. */
export function updateCallMembers(
  known: CallMembers,
  roster: Record<string, unknown>,
  options: CallMembersOptions,
): CallMembers {
  const members = new Map(known);
  for (const [id, news] of Object.entries(asRecord(roster["participants"]))) {
    if (BOT_RE.test(id)) continue;
    const before = known.get(id);
    const entry = news === null ? { state: "inactive" } : asRecord(news);
    const version = Number(entry["version"] ?? roster["sequenceNumber"] ?? before?.version ?? 0);
    if (before !== undefined && version < before.version) continue;
    members.set(id, readMember(id, { ...entry, version }, before, options));
  }
  return members;
}

/** This side of the call, as Teams sees it. */
export function findSelf(members: CallMembers): CallMember | undefined {
  return [...members.values()].find(({ view }) => view.isSelf);
}

/**
 * Whether others mute this side now. Teams can still say so in its answer to an unmute, which is
 * the first report with a new state number, and that must not undo it.
 */
export function isMutedAnew(self: CallMember, before: CallMember | undefined): boolean {
  const isAnswer = before?.isMutedByOthers === true && self.stateNumber !== before.stateNumber;
  return self.isMutedByOthers && !isAnswer;
}

/** Those who are in the call itself, for on screen. */
export function listCallPeople(members: CallMembers): Array<CallPersonView> {
  return [...members.values()]
    .filter(({ presence }) => presence === "here")
    .map(({ view }) => view);
}
