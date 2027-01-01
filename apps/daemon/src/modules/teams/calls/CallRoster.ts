import type { CallPersonView } from "@airdust/contracts";

import { logCall } from "./callLog.ts";
import {
  type CallMember,
  type CallMembers,
  type CallMembersOptions,
  describeRoster,
  findSelf,
  updateCallBots,
  isMutedAnew,
  listCallPeople,
  updateCallMembers,
} from "./callPeople.ts";
import { type CallRecording, updateCallRecording } from "./callRecording.ts";

/** What changed for this side. */
interface SelfChange extends Pick<CallMember, "presence"> {
  /** Others mute it now. */
  readonly isMutedAnew: boolean;
}

/** Who is in a call and whether it is recorded, as far as Teams told. */
export class CallRoster {
  members: CallMembers = new Map();
  private lastNote = "";
  private bots: ReadonlySet<string> = new Set();
  private recording: CallRecording = { isOn: false, sequence: 0 };

  /** This side of the call, as Teams sees it. */
  get self(): CallMember | undefined {
    return findSelf(this.members);
  }

  listPeople(): Array<CallPersonView> {
    return listCallPeople(this.members);
  }

  /** Whether the own camera and screen may be watched. A recorder can watch too. */
  hasViewers(): boolean {
    return this.bots.size > 0 || this.listPeople().some(({ isSelf }) => !isSelf);
  }

  /** What the window shows of it. */
  describe() {
    const { isOn: isRecorded } = this.recording;
    const people = this.listPeople();
    return { kind: "people", people, hasViewers: this.hasViewers(), isRecorded } as const;
  }

  /** Works in what Teams tells about the meeting itself. Says whether that changed anything. */
  updateMeeting(news: Record<string, unknown>): boolean {
    const { isOn: wasOn } = this.recording;
    this.recording = updateCallRecording(this.recording, news);
    const { isOn } = this.recording;
    if (isOn !== wasOn) logCall(isOn ? "recording started" : "recording stopped");
    return isOn !== wasOn;
  }

  /** Works in what Teams tells. The same news over and over is only written down once. */
  update(news: Record<string, unknown>, options: CallMembersOptions): SelfChange | undefined {
    const known = this.members;
    const before = this.self;
    this.members = updateCallMembers(known, news, options);
    this.bots = updateCallBots(this.bots, news);
    const note = describeRoster(news, known, this.members, options);
    if (note !== this.lastNote) logCall(`people: ${note}`);
    this.lastNote = note;
    const { self } = this;
    if (self === undefined || self === before) return undefined;
    return { presence: self.presence, isMutedAnew: isMutedAnew(self, before) };
  }
}
