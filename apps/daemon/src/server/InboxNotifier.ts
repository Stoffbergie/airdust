// @effect-diagnostics globalDate:off globalTimers:off
import type { ItemInView } from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/chatSources";
import { INBOX_LINK, type ItemPlace, writeItemLink } from "@airdust/shared/itemLink";

import { changeMacNotes } from "../adapters/macNotes.ts";
import type { MacNote } from "../adapters/macNotifier.ts";
import { reportSyncError } from "../adapters/syncAllProviders.ts";
import { isPageLinked } from "../adapters/whatsapp/whatsappPage.ts";
import { hasSendShortcut } from "../adapters/whatsapp/whatsappShortcut.ts";
import { findDraftInBox } from "../store/draftPlace.ts";
import { type InboxNews, queryInboxNews, queryInviteIds } from "../store/InboxNewsQuery.ts";
import { isCallMessage } from "../store/incomingCalls.ts";
import {
  loadNotificationState,
  type NotificationState,
  saveNotificationState,
  type ShownNote,
} from "../store/NotificationState.ts";
import type { StoreDb } from "../store/StoreDb.ts";

const GATHER_MS = 2000;
const LATE_AFTER_MS = 2 * 60_000;
const LATE_GATHER_MS = 10_000;
const LONGEST_AGE_MS = 12 * 60 * 60_000;
const CROWD_WINDOW_MS = 60_000;
const MOST_BY_THEMSELVES = 4;
const GROUP_NOTE_ID = "new-messages";
const GONE_INVITES_KEPT = 200;
const KINDS_THAT_COME_IN: ReadonlySet<string> = new Set(["mail", "channel", "agent"]);

function readThreadParentId({ channelId, threadId }: InboxNews): string | undefined {
  return channelId === undefined || threadId === channelId ? undefined : threadId;
}

/** Tells whether an item is dated by when it came. An invite has the date of its event. */
function hasOwnTime(item: InboxNews): boolean {
  return item.hasWoken || KINDS_THAT_COME_IN.has(item.kind);
}

function isNewInvite(item: InboxNews, { knownInvites }: NotificationState): boolean {
  if (item.kind !== "calendar" || knownInvites === undefined) return false;
  return !knownInvites.includes(item.id);
}

/**
 * Whether an item came in or came back. macOS announces reminders itself, also with Reminders
 * closed, so those only count when they come back from a snooze.
 */
function hasArrived(item: InboxNews, state: NotificationState, fromMs: number): boolean {
  if (!hasOwnTime(item)) return isNewInvite(item, state);
  return item.cameAtMs > fromMs && item.cameAtMs > (state.seen[item.id] ?? 0);
}

/** A message that only says that there is a call stays quiet, as the call notifies itself. */
function isNews(item: InboxNews): boolean {
  return item.hasWoken || (item.isUnread && !item.isOwn && !isCallMessage(item.targetId));
}

/** Keeps some that are gone, for when a calendar is missing for a moment. */
function addInvites(
  current: ReadonlyArray<string>,
  known: ReadonlyArray<string> = [],
): ReadonlyArray<string> {
  const gone = known.filter((id) => !current.includes(id));
  return [...current, ...gone.slice(0, GONE_INVITES_KEPT)];
}

function describePlace(item: InboxNews): ItemPlace {
  const { source, targetId, channelId } = item;
  if (item.kind === "channel" && isChatSource(source)) {
    return { source, targetId, channelId, threadParentId: readThreadParentId(item) };
  }
  if (item.kind === "calendar") return { source: "calendar", targetId };
  if (item.kind === "reminder") return { source: "reminders", targetId: item.threadId };
  return { source: "mail", targetId: item.id };
}

function describeInvite(item: InboxNews): MacNote {
  return {
    id: item.id,
    targetId: item.targetId,
    title: `Invite: ${item.sender}`,
    subtitle: `${item.dayLabel} ${item.title}`,
    body: item.snippet,
    link: writeItemLink(describePlace(item)),
    actions: "inbox",
  };
}

/**
 * WhatsApp messages need more than sending turned on: the shortcut that the person adds, or the
 * page they linked.
 */
function canAnswer(item: InboxNews, isSendingOn: boolean): boolean {
  if (item.kind !== "channel" || !isSendingOn) return false;
  return item.source !== "whatsapp" || hasSendShortcut() || isPageLinked();
}

function describeActions(
  item: InboxNews,
  isSendingOn: boolean,
): Pick<MacNote, "actions" | "channelId" | "parentId"> {
  if (!canAnswer(item, isSendingOn)) return { actions: "inbox" };
  return {
    actions: "chat",
    channelId: item.channelId,
    parentId: readThreadParentId(item) ?? (item.isInChannel ? item.targetId : undefined),
  };
}

function describeNote(item: InboxNews, isSendingOn: boolean): MacNote {
  if (item.kind === "calendar") return describeInvite(item);
  const isFromSomeone = KINDS_THAT_COME_IN.has(item.kind);
  const [title, subtitle] = isFromSomeone ? [item.sender, item.title] : [item.title, item.sender];
  return {
    id: item.id,
    targetId: item.targetId,
    title,
    subtitle: subtitle === title ? undefined : subtitle,
    body: item.snippet,
    link: writeItemLink(describePlace(item)),
    ...describeActions(item, isSendingOn),
  };
}

/** Leaves out the copies in other accounts of a mail sent to more of the person's own addresses. */
function dropCopies(items: ReadonlyArray<InboxNews>): ReadonlyArray<InboxNews> {
  const readWords = ({ sender, title, snippet }: InboxNews) =>
    JSON.stringify([sender, title, snippet]);
  const accountByWords = new Map(items.map((item) => [readWords(item), item.accountId]));
  return items.filter((item) => accountByWords.get(readWords(item)) === item.accountId);
}

function listByThemselves(shown: ReadonlyArray<ShownNote>): ReadonlyArray<string> {
  return shown.filter((note) => !note.isGrouped).map((note) => note.id);
}

/** Has macOS show what comes into the inbox, once each, and takes it away when it was read. */
export class InboxNotifier {
  private readonly store: StoreDb;
  private readonly isWindowOpen: () => boolean;
  private readonly knowsInvites: () => boolean;
  private state: NotificationState;
  private inView: ItemInView = {};
  private timer: ReturnType<typeof setTimeout> | undefined;
  private hasWaitedForLate = false;

  constructor(
    options: { readonly store: StoreDb; readonly isWindowOpen: () => boolean },
    knowsInvites: () => boolean,
  ) {
    this.store = options.store;
    this.isWindowOpen = options.isWindowOpen;
    this.knowsInvites = knowsInvites;
    this.state = loadNotificationState(options.store);
  }

  get isOn(): boolean {
    return this.state.isOn;
  }

  /** When notifications were turned on, if they are. */
  get onSinceMs(): number | undefined {
    return this.state.isOn ? this.state.sinceMs : undefined;
  }

  /** Turns notifications on, for what comes in after `fromMs`, or off. */
  turn(isOn: boolean, fromMs = Date.now()): void {
    if (isOn === this.state.isOn) return;
    const { shown } = this.state;
    this.stop();
    this.hasWaitedForLate = false;
    this.save({ isOn, sinceMs: fromMs, seen: {}, shown: [] });
    if (shown.length > 0) this.send([], [...listByThemselves(shown), GROUP_NOTE_ID]);
    this.learnInvites();
    this.noteChange();
  }

  setInView(item: ItemInView): void {
    this.inView = item;
    this.noteChange();
  }

  /** Keeps something quiet that the person put back in the inbox themselves. */
  ignore(id: string): void {
    this.save({ ...this.state, seen: { ...this.state.seen, [id]: Date.now() } });
  }

  /** Looks at the inbox shortly, so that what comes in together is taken together. */
  noteChange(): void {
    if (this.state.isOn && this.timer === undefined) this.lookIn(GATHER_MS);
  }

  /** The invites that are there at the first read are not new. */
  noteCalendarRead(): void {
    if (this.state.knownInvites === undefined) this.learnInvites();
  }

  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private lookIn(waitMs: number): void {
    this.timer = setTimeout(() => {
      this.timer = undefined;
      try {
        this.look();
      } catch (err) {
        reportSyncError("notifications", err);
      }
    }, waitMs);
  }

  private look(): void {
    const nowMs = Date.now();
    const { seen, shown, sinceMs } = this.state;
    const fromMs = Math.max(sinceMs, nowMs - LONGEST_AGE_MS);
    const items = queryInboxNews(this.store.db, { fromMs, ids: shown.map((note) => note.id) });
    const unseen = items.filter((item) => hasArrived(item, this.state, fromMs));
    const news = dropCopies(unseen.filter((item) => isNews(item) && !this.isInView(item)));
    if (!this.hasWaitedForLate && news.some((item) => item.cameAtMs < nowMs - LATE_AFTER_MS)) {
      this.hasWaitedForLate = true;
      this.lookIn(LATE_GATHER_MS);
      return;
    }
    this.hasWaitedForLate = false;
    this.learnInvites();
    const kept = this.listStillShown(items, news);
    if (unseen.length === 0 && kept.length === shown.length) return;
    const recentlySeen = Object.entries(seen).filter(([, cameAtMs]) => cameAtMs > fromMs);
    this.show(news, kept, {
      ...Object.fromEntries(recentlySeen),
      ...Object.fromEntries(unseen.filter(hasOwnTime).map((item) => [item.id, item.cameAtMs])),
    });
  }

  private learnInvites(): void {
    const { knownInvites } = this.state;
    if (knownInvites === undefined && !this.knowsInvites()) return;
    const inviteIds = queryInviteIds(this.store.db);
    if (knownInvites !== undefined && inviteIds.every((id) => knownInvites.includes(id))) return;
    this.save({ ...this.state, knownInvites: addInvites(inviteIds, knownInvites) });
  }

  private listStillShown(
    items: ReadonlyArray<InboxNews>,
    news: ReadonlyArray<InboxNews>,
  ): ReadonlyArray<ShownNote> {
    const newIds = new Set(news.map((item) => item.id));
    const openItems = new Map(items.map((item) => [item.id, item]));
    return this.state.shown.filter(({ id, wasUnread }) => {
      const item = openItems.get(id);
      if (item === undefined || newIds.has(id) || this.isInView(item)) return false;
      return item.isUnread || !wasUnread;
    });
  }

  private show(
    news: ReadonlyArray<InboxNews>,
    kept: ReadonlyArray<ShownNote>,
    seen: NotificationState["seen"],
  ): void {
    const nowMs = Date.now();
    const isRecent = (note: ShownNote) => note.postedAtMs > nowMs - CROWD_WINDOW_MS;
    const recentCount = kept.filter(isRecent).length + news.length;
    const isCrowd = news.length > 0 && recentCount > MOST_BY_THEMSELVES;
    const added = news.map((item) => ({
      id: item.id,
      postedAtMs: nowMs,
      wasUnread: item.isUnread,
      isGrouped: isCrowd,
    }));
    const before = this.state.shown;
    const stays = isCrowd
      ? kept.map((note) => (isRecent(note) ? { ...note, isGrouped: true } : note))
      : kept;
    const shown = [...stays, ...added];
    this.save({ ...this.state, seen, shown });
    const byThemselves = new Set(listByThemselves(shown));
    const gone = listByThemselves(before).filter((id) => !byThemselves.has(id));
    const isGroupGone =
      before.some((note) => note.isGrouped) && !shown.some((note) => note.isGrouped);
    const groupNote = {
      id: GROUP_NOTE_ID,
      title: "New messages",
      link: INBOX_LINK,
      isQuiet: before.some((note) => note.isGrouped && isRecent(note)),
    };
    this.send(
      isCrowd ? [groupNote] : news.map((item) => describeNote(item, this.store.allowSend)),
      isGroupGone ? [...gone, GROUP_NOTE_ID] : gone,
    );
  }

  private isInView(item: InboxNews): boolean {
    if (!this.isWindowOpen()) return false;
    const { inboxId, channelId, threadParentId, isTimelineHidden } = this.inView;
    if (item.id === inboxId) return true;
    if (item.channelId === undefined || item.channelId !== channelId) return false;
    if (item.kind === "agent") return this.isInOpenBox(item.id, channelId);
    const itemThreadId = readThreadParentId(item);
    if (itemThreadId === undefined) {
      return isTimelineHidden !== true || item.targetId === threadParentId;
    }
    return itemThreadId === threadParentId;
  }

  /** Whether a draft stands in the message box of the chat or the thread that is open. */
  private isInOpenBox(inboxId: string, channelId: string): boolean {
    const { threadParentId, isTimelineHidden } = this.inView;
    const { db } = this.store;
    if (threadParentId !== undefined) {
      if (findDraftInBox(db, { channelId, threadParentId }) === inboxId) return true;
    }
    return isTimelineHidden !== true && findDraftInBox(db, { channelId }) === inboxId;
  }

  private save(state: NotificationState): void {
    saveNotificationState(this.store, state);
    this.state = state;
  }

  private send(post: ReadonlyArray<MacNote>, remove: ReadonlyArray<string>): void {
    if (post.length === 0 && remove.length === 0) return;
    changeMacNotes({ post, remove });
  }
}
