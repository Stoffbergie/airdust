import type { CallPersonView } from "@airdust/contracts";

import { logCall } from "./callLog.ts";
import {
  type CallMember,
  type CallMembers,
  type CallMembersOptions,
  describeRoster,
  findSelf,
  listCallPeople,
  updateCallMembers,
} from "./callPeople.ts";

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
  update(news: Record<string, unknown>, options: CallMembersOptions): void {
    const known = this.members;
    this.members = updateCallMembers(known, news, options);
    const note = describeRoster(news, known, this.members, options);
    if (note === this.lastNote) return;
    this.lastNote = note;
    logCall(`people: ${note}`);
  }
}
