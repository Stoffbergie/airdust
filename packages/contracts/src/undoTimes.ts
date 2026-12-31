import * as Schema from "effect/Schema";

/** Seconds in which the person can take back what they send. A chat message never waits over five. */
export const OwnUndoSeconds = Schema.Literals([0, 1, 2, 3, 4, 5, 6, 7, 8]);
export type OwnUndoSeconds = typeof OwnUndoSeconds.Type;

/** Seconds in which the person can stop what an agent sends by itself. */
export const AgentUndoSeconds = Schema.Literals([0, 5, 10, 15, 20, 30, 45, 60]);
export type AgentUndoSeconds = typeof AgentUndoSeconds.Type;

/** How long a message waits before it goes out. At zero it cannot be taken back. */
export const UndoTimes = Schema.Struct({ own: OwnUndoSeconds, agents: AgentUndoSeconds });
export type UndoTimes = typeof UndoTimes.Type;
