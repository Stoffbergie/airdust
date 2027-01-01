import { findSendingKind } from "@airdust/shared/agents/agentRights";

import type { ScopedDb } from "../scoped/ScopedDb.ts";

const SENDING_NOTES = {
  messages: "send replies and new messages",
  events: "add events and invite people",
  both: "send replies and new messages, and in calendars add events and invite people,",
} as const;

/** Says what a connection may send by itself. In a calendar that is events, and elsewhere messages. */
export function describeSendingIn(scoped: ScopedDb): string {
  const ids = scoped.accounts.map(({ id }) => id).filter((id) => scoped.levelIn(id) === "write");
  return `${SENDING_NOTES[findSendingKind(ids)]} without asking`;
}
