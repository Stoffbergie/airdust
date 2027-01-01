import type { AppMeetings } from "../../appModule.ts";
import { lookAtMeetingCall } from "./teamsMeetingCalls.ts";
import { settleUncertainMeetings, UncertainMeetingCheck } from "./teamsMeetingCheck.ts";
import { sendTeamsMeeting } from "./teamsSendMeeting.ts";
import { CAN_SEND_SERIES } from "./teamsSeries.ts";

export const TEAMS_MEETINGS: AppMeetings = {
  lookAtCall: lookAtMeetingCall,
  canRepeat: CAN_SEND_SERIES,
  deliver: (store, row, findRefusal) => sendTeamsMeeting(store, row, findRefusal),
  settleUncertain: (store) => settleUncertainMeetings(store),
  makeUncertainCheck: () => new UncertainMeetingCheck(),
};
