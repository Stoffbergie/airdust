import { createContext, useContext } from "react";

import type { MeetingNowView } from "@airdust/contracts";

/** The meetings that are on or about to start, for whatever shows one of them. */
export const MeetingsNowContext = createContext<ReadonlyArray<MeetingNowView> | undefined>(
  undefined,
);

/**
 * What is known of the call of a meeting: nothing, that it is not on, or since when it is. The same
 * meeting in another calendar has the same title and start.
 */
export function useMeetingCall(
  meeting: Pick<MeetingNowView, "title" | "startAt"> | null | undefined,
): MeetingNowView["call"] {
  const meetings = useContext(MeetingsNowContext);
  return meetings?.find(
    ({ title, startAt }) => title === meeting?.title && startAt === meeting.startAt,
  )?.call;
}
