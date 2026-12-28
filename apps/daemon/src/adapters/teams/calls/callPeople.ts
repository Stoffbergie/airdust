import type { CallPersonView } from "@airdust/contracts";

import { asRecord, asRecords, asString } from "../../jsonValue.ts";

/** Someone Teams told about. Who left is kept, so that older news cannot bring them back. */
export interface CallMember {
  readonly presence: "here" | "waiting" | "gone";
  readonly version: number;
  /** The last that Teams said about this device. For everyone else it says nothing. */
  readonly mute: {
    /** Whether an organizer muted it, instead of the person. */
    readonly isByOthers: boolean;
    /** Which change of its own state this is, counted by this side. */
    readonly stateNumber: number;
  };
  readonly view: CallPersonView;
}

export type CallMembers = ReadonlyMap<string, CallMember>;

export interface CallMembersOptions {
  readonly selfId: string;
  /** The device this side is in the call with, as someone can be in it with more than one. */
  readonly selfEndpointId: string;
  readonly findPicture: (personId: string) => string | undefined;
}

type Endpoint = Record<string, unknown>;

const BOT_RE = /^28:/;

/** Someone who only looks at the screen before a meeting is not in it yet. */
function isInCall(endpoint: Endpoint): boolean {
  const properties = asRecord(asRecord(endpoint["endpointState"])["endpointProperties"]);
  return endpoint["call"] !== undefined && properties["preheatProperties"] !== 1;
}

/** The devices someone is in the call with. For this side that is only its own, once it is listed. */
function listEndpoints(
  entry: Record<string, unknown>,
  ownEndpointId: string | undefined,
): ReadonlyArray<Endpoint> {
  const endpoints = asRecord(entry["endpoints"]);
  const own = ownEndpointId === undefined ? undefined : endpoints[ownEndpointId];
  return own === undefined ? Object.values(endpoints).map(asRecord) : [asRecord(own)];
}

function readPresence(
  entry: Record<string, unknown>,
  endpoints: ReadonlyArray<Endpoint>,
  before: CallMember | undefined,
): CallMember["presence"] {
  if (entry["state"] === "inactive") return "gone";
  if (entry["endpoints"] === undefined) return before?.presence ?? "here";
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
  { selfId, selfEndpointId, findPicture }: CallMembersOptions,
): CallMember {
  const isSelf = id.toLowerCase() === selfId.toLowerCase();
  const listed = listEndpoints(entry, isSelf ? selfEndpointId : undefined);
  const endpoints = listed.filter(isInCall);
  const ownEndpoint = asRecord(asRecord(entry["endpoints"])[selfEndpointId]);
  const isKnown = entry["endpoints"] === undefined && before !== undefined;
  const view = {
    id,
    name: asString(asRecord(entry["details"])["displayName"]) || before?.view.name || "Someone",
    isSelf,
    avatarUrl: before === undefined ? findPicture(id) : before.view.avatarUrl,
    isMuted: endpoints.length > 0 && endpoints.every(isMuted),
    soundIds: endpoints.flatMap(listSounds).map((stream) => Number(stream["sourceId"])),
  };
  return {
    presence: readPresence(entry, listed, before),
    version: Number(entry["version"] ?? 0),
    mute: isKnown
      ? before.mute
      : {
          isByOthers: isMutedByOthers(ownEndpoint),
          stateNumber: readStateNumber(ownEndpoint),
        },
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
  if (self.mute === before?.mute) return false;
  const isAnswer =
    before?.mute.isByOthers === true && self.mute.stateNumber !== before.mute.stateNumber;
  return self.mute.isByOthers && !isAnswer;
}

/** Those who are in the call itself, for on screen. */
export function listCallPeople(members: CallMembers): Array<CallPersonView> {
  return [...members.values()]
    .filter(({ presence }) => presence === "here")
    .map(({ view }) => view);
}
