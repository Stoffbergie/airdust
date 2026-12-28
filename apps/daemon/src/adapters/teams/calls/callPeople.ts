import type { CallPersonView } from "@airdust/contracts";

import { asRecord, asRecords, asString } from "../../jsonValue.ts";

export type CallPeople = ReadonlyMap<string, CallPersonView>;

export interface CallPeopleOptions {
  readonly selfId: string;
  readonly findPicture: (personId: string) => string | undefined;
}

function listEntries(people: unknown): Array<readonly [string, Record<string, unknown> | null]> {
  if (Array.isArray(people)) {
    return asRecords(people).map((entry) => [asString(entry["id"]), entry]);
  }
  return Object.entries(asRecord(people)).map(([id, entry]) => [
    id,
    entry === null ? null : asRecord(entry),
  ]);
}

/** Someone without a single device left in the call is gone. */
function hasLeft(entry: Record<string, unknown> | null): entry is null {
  if (entry === null) return true;
  const endpoints = entry["endpoints"];
  return endpoints !== undefined && Object.keys(asRecord(endpoints)).length === 0;
}

function readMuted(entry: Record<string, unknown>): boolean | undefined {
  const states = [...Object.values(asRecord(entry["endpoints"])).map(asRecord), entry]
    .map((state) => state["isMuted"])
    .filter((isMuted) => typeof isMuted === "boolean");
  return states.length === 0 ? undefined : states.every((isMuted) => isMuted);
}

function describePerson(
  id: string,
  entry: Record<string, unknown>,
  before: CallPersonView | undefined,
  { selfId, findPicture }: CallPeopleOptions,
): CallPersonView {
  const name = asString(asRecord(entry["details"] ?? entry)["displayName"]);
  return {
    id,
    name: name || before?.name || "Someone",
    isSelf: id.toLowerCase() === selfId.toLowerCase(),
    isMuted: readMuted(entry) ?? before?.isMuted ?? false,
    avatarUrl: before === undefined ? findPicture(id) : before.avatarUrl,
  };
}

/** Works a roster of Teams into who was known. Most only name who came, changed or left. */
export function updateCallPeople(
  known: CallPeople,
  update: Record<string, unknown>,
  options: CallPeopleOptions,
): CallPeople {
  const roster = asRecord(update["roster"] ?? update);
  const isWhole = asString(roster["type"]).toLowerCase() === "full";
  const people = new Map(isWhole ? [] : known);
  for (const [key, entry] of listEntries(roster["participants"] ?? update["participants"])) {
    if (hasLeft(entry)) {
      people.delete(key.toLowerCase());
      continue;
    }
    const id = asString(asRecord(entry["details"])["id"]) || asString(entry["id"]) || key;
    if (id === "") continue;
    people.set(id.toLowerCase(), describePerson(id, entry, known.get(id.toLowerCase()), options));
  }
  return people;
}
