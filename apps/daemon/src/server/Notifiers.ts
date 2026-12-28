import type { StoreDb } from "../store/StoreDb.ts";
import { InboxNotifier } from "./InboxNotifier.ts";
import { MeetingNotifier } from "./MeetingNotifier.ts";
import { ReplyNotifier } from "./ReplyNotifier.ts";
import { UnreadBadge } from "./UnreadBadge.ts";

/** Everything macOS shows of Airdust without a window. */
export class Notifiers {
  readonly inbox: InboxNotifier;
  readonly replies: ReplyNotifier;
  private readonly meetings: MeetingNotifier;
  private readonly unreadBadge: UnreadBadge;

  constructor(
    options: { readonly store: StoreDb; readonly isWindowOpen: () => boolean },
    knowsInvites: () => boolean,
  ) {
    const { store } = options;
    this.inbox = new InboxNotifier(options, knowsInvites);
    this.replies = new ReplyNotifier({ store, isOn: () => this.inbox.isOn });
    this.meetings = new MeetingNotifier({ store, isOn: () => this.inbox.isOn });
    this.unreadBadge = new UnreadBadge(store);
  }

  start(): void {
    this.meetings.start();
    this.unreadBadge.noteChange();
  }

  stop(): void {
    this.inbox.stop();
    this.meetings.stop();
    this.unreadBadge.stop();
  }

  /** Brings what macOS shows up to date. */
  noteChange(): void {
    this.inbox.noteChange();
    this.meetings.noteChange();
    this.replies.noteChange();
    this.unreadBadge.noteChange();
  }
}
