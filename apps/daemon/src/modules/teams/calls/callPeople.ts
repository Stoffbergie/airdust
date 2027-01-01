import type { CallPersonView } from "@airdust/contracts";

import { asRecord, asRecords, asString } from "../../../formats/jsonValue.ts";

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
  /** What their camera and shared screen are called while they send one. */
  readonly cameraId: number | undefined;
  readonly screenId: number | undefined;
  readonly view: CallPersonView;
}

export type CallMembers = ReadonlyMap<string, CallMember>;

export interface CallMembersOptions {
  readonly selfId: string;
  /** The device this side is in the call with, as someone can be in it with more than one. */
  readonly selfEndpointId: string;
  readonly findPicture: (personId: string) => string | undefined;
  /** Teams already names someone while it still rings them. */
  readonly isRinging: boolean;
}

type Endpoint = Record<string, unknown>;

const BOT_RE = /^28:/;

function isSamePerson(id: string, otherId: string): boolean {
  return id.toLowerCase() === otherId.toLowerCase();
}

/** Someone who only looks at the screen before a meeting is not in it yet. */
function isInCall(endpoint: Endpoint): boolean {
  const properties = asRecord(asRecord(endpoint["endpointState"])["endpointProperties"]);
  return endpoint["call"] !== undefined && properties["preheatProperties"] !== 1;
}

function readPresence(
  entry: Record<string, unknown>,
  endpoints: ReadonlyArray<Endpoint>,
  before: CallMember | undefined,
  isRinging: boolean,
): CallMember["presence"] {
  if (entry["state"] === "inactive") return "gone";
  if (entry["endpoints"] === undefined) return before?.presence ?? (isRinging ? "gone" : "here");
  if (endpoints.some(isInCall)) return "here";
  return endpoints.some((endpoint) => endpoint["lobby"] !== undefined) ? "waiting" : "gone";
}

function listStreams(endpoint: Endpoint, type: string): ReadonlyArray<Record<string, unknown>> {
  const streams = asRecords(asRecord(endpoint["call"])["mediaStreams"]);
  return streams.filter((stream) => stream["type"] === type);
}

function listSounds(endpoint: Endpoint): ReadonlyArray<Record<string, unknown>> {
  return listStreams(endpoint, "audio");
}

/** Finds the picture that someone sends now, on whichever of their devices. */
function findPictureId(endpoints: ReadonlyArray<Endpoint>, type: string): number | undefined {
  const streams = endpoints.flatMap((endpoint) => listStreams(endpoint, type));
  const sent = streams.find(
    ({ direction }) => direction === "sendrecv" || direction === "sendonly",
  );
  return sent === undefined ? undefined : Number(sent["sourceId"]);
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
  { selfId, selfEndpointId, findPicture, isRinging }: CallMembersOptions,
): CallMember {
  const listed = Object.values(asRecord(entry["endpoints"])).map(asRecord);
  const endpoints = listed.filter(isInCall);
  const name = asString(asRecord(entry["details"])["displayName"]);
  const presence = readPresence(entry, listed, before, isRinging);
  const version = Number(entry["version"] ?? 0);
  if (entry["endpoints"] === undefined && before !== undefined) {
    const view = { ...before.view, name: name || before.view.name };
    return { ...before, presence, version, view };
  }
  const ownEndpoint = asRecord(asRecord(entry["endpoints"])[selfEndpointId]);
  const cameraId = findPictureId(endpoints, "video");
  const screenId = findPictureId(endpoints, "applicationsharing-video");
  return {
    presence,
    version,
    mute: {
      isByOthers: isMutedByOthers(ownEndpoint),
      stateNumber: readStateNumber(ownEndpoint),
    },
    cameraId,
    screenId,
    view: {
      id,
      name: name || before?.view.name || "Someone",
      isSelf: isSamePerson(id, selfId),
      isOtherDevice: false,
      avatarUrl: before === undefined ? findPicture(id) : before.view.avatarUrl,
      isMuted: endpoints.length > 0 && endpoints.every(isMuted),
      hasCamera: cameraId !== undefined,
      isSharing: screenId !== undefined,
      soundIds: endpoints.flatMap(listSounds).map((stream) => Number(stream["sourceId"])),
    },
  };
}

/** This side, and then each other device the same person is in the call with. */
function readOwnMembers(
  id: string,
  entry: Record<string, unknown>,
  before: CallMember | undefined,
  options: CallMembersOptions,
): ReadonlyArray<CallMember> {
  if (entry["endpoints"] === undefined) return [readMember(id, entry, before, options)];
  const devices = Object.entries(asRecord(entry["endpoints"]));
  const own = devices.filter(([deviceId]) => deviceId === options.selfEndpointId);
  const others = devices.filter(
    ([deviceId, device]) => deviceId !== options.selfEndpointId && isInCall(asRecord(device)),
  );
  const readDevices = (listed: typeof devices) =>
    readMember(id, { ...entry, endpoints: Object.fromEntries(listed) }, before, options);
  return [
    readDevices(own),
    ...others.map((device) => {
      const member = readDevices([device]);
      const view = { ...member.view, id: `${id} ${device[0]}`, isSelf: false, isOtherDevice: true };
      return { ...member, view };
    }),
  ];
}

/** News about the own person names all their devices, or none when it is about something else. */
function forgetOtherDevices(
  members: Map<string, CallMember>,
  entry: Record<string, unknown>,
): void {
  if (entry["endpoints"] === undefined && entry["state"] !== "inactive") return;
  for (const [id, { view }] of members) if (view.isOtherDevice) members.delete(id);
}

/** Which programs are in the call, such as the recorder of Teams. They are not shown. */
export function updateCallBots(
  known: ReadonlySet<string>,
  roster: Record<string, unknown>,
): ReadonlySet<string> {
  const bots = new Set(known);
  for (const [id, news] of Object.entries(asRecord(roster["participants"]))) {
    if (!BOT_RE.test(id)) continue;
    if (news === null || asRecord(news)["state"] === "inactive") bots.delete(id);
    else bots.add(id);
  }
  return bots;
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
    const latest = { ...entry, version };
    if (!isSamePerson(id, options.selfId)) {
      members.set(id, readMember(id, latest, before, options));
      continue;
    }
    forgetOtherDevices(members, latest);
    for (const member of readOwnMembers(id, latest, before, options)) {
      members.set(member.view.id, member);
    }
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

/** Those who are in the call itself, for on screen. Teams can name others before this device. */
export function listCallPeople(members: CallMembers): Array<CallPersonView> {
  return [...members.values()]
    .filter(({ presence, view }) => presence === "here" || view.isSelf)
    .map(({ view }) => view);
}

/** Counts what one report of Teams said and what came of it, for the log. It names nobody. */
export function describeRoster(
  roster: Record<string, unknown>,
  known: CallMembers,
  members: CallMembers,
  { selfId, selfEndpointId }: CallMembersOptions,
): string {
  const entries = Object.entries(asRecord(roster["participants"]));
  const people = entries.map(([id]) => id).filter((id) => !BOT_RE.test(id));
  const isOlder = (id: string) => known.has(id) && known.get(id) === members.get(id);
  const count = (presence: CallMember["presence"]) =>
    people.filter((id) => !isOlder(id) && members.get(id)?.presence === presence).length;
  const own = asRecord(entries.find(([id]) => isSamePerson(id, selfId))?.[1])["endpoints"];
  const isListed = asRecord(own)[selfEndpointId] !== undefined;
  const ownDevices = `${String(Object.keys(asRecord(own)).length)} ${isListed ? "with" : "without"} this one`;
  const total = asRecord(roster["participantCounts"])["totalParticipants"];
  return [
    `Teams named ${String(entries.length)}`,
    `counts ${typeof total === "number" ? String(total) : "nothing"}`,
    `${String(count("here"))} here`,
    `${String(count("waiting"))} waiting`,
    `${String(count("gone"))} gone`,
    `${String(people.filter(isOlder).length)} older news`,
    `${String(entries.length - people.length)} bots`,
    `own devices ${own === undefined ? "not named" : ownDevices}`,
    `shown ${String(listCallPeople(members).length)}`,
  ].join(", ");
}
