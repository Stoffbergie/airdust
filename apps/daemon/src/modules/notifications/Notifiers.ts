import type { StoreDb } from "../../store/StoreDb.ts";
import type { AccessRequests } from "../agents/AccessRequests.ts";
import { UnreadBadge } from "../inbox/UnreadBadge.ts";
import { AccessNotifier } from "./AccessNotifier.ts";
import { CallNotifier } from "./CallNotifier.ts";
import { InboxNotifier } from "./InboxNotifier.ts";
import { MeetingNotifier } from "./MeetingNotifier.ts";
import { ReplyNotifier } from "./ReplyNotifier.ts";

/** Everything macOS shows of Airdust without a window. */
export class Notifiers {
  readonly inbox: InboxNotifier;
  readonly replies: ReplyNotifier;
  readonly calls: CallNotifier;
  private readonly access: AccessNotifier;
  private readonly meetings: MeetingNotifier;
  private readonly unreadBadge: UnreadBadge;

  constructor(
    options: { readonly store: StoreDb; readonly isWindowOpen: () => boolean },
    knowsInvites: () => boolean,
  ) {
    const { store } = options;
    this.inbox = new InboxNotifier(options, knowsInvites);
    this.replies = new ReplyNotifier({ store, isOn: () => this.inbox.isOn });
    this.calls = new CallNotifier({ store, onSinceMs: () => this.inbox.onSinceMs });
    this.access = new AccessNotifier({ store, isOn: () => this.inbox.isOn });
    this.meetings = new MeetingNotifier({ store, isOn: () => this.inbox.isOn });
    this.unreadBadge = new UnreadBadge(store);
  }

  start(): void {
    this.meetings.start();
    this.unreadBadge.noteChange();
  }

  stop(): void {
    this.inbox.stop();
    this.calls.stop();
    this.meetings.stop();
    this.unreadBadge.stop();
  }

  /** Brings what macOS shows up to date. */
  noteChange(accessRequests: AccessRequests): void {
    this.inbox.noteChange();
    this.meetings.noteChange();
    this.replies.noteChange();
    this.calls.noteChange();
    this.access.noteChange(accessRequests);
    this.unreadBadge.noteChange();
  }
}
