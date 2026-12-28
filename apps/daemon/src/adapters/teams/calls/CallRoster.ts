import type { CallPersonView } from "@airdust/contracts";

import { logCall } from "./callLog.ts";
import {
  type CallMember,
  type CallMembers,
  type CallMembersOptions,
  describeRoster,
  findSelf,
  isMutedAnew,
  listCallPeople,
  updateCallMembers,
} from "./callPeople.ts";

/** What changed for this side. */
interface SelfChange extends Pick<CallMember, "presence"> {
  /** Others mute it now. */
  readonly isMutedAnew: boolean;
}

/** Who is in a call, as far as Teams told. */
export class CallRoster {
  members: CallMembers = new Map();
  private lastNote = "";

  /** This side of the call, as Teams sees it. */
  get self(): CallMember | undefined {
    return findSelf(this.members);
  }

  listPeople(): Array<CallPersonView> {
    return listCallPeople(this.members);
  }

  /** Works in what Teams tells. The same news over and over is only written down once. */
  update(news: Record<string, unknown>, options: CallMembersOptions): SelfChange | undefined {
    const known = this.members;
    const before = this.self;
    this.members = updateCallMembers(known, news, options);
    const note = describeRoster(news, known, this.members, options);
    if (note !== this.lastNote) logCall(`people: ${note}`);
    this.lastNote = note;
    const { self } = this;
    if (self === undefined || self === before) return undefined;
    return { presence: self.presence, isMutedAnew: isMutedAnew(self, before) };
  }
}
