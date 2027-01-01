// @effect-diagnostics globalTimers:off
import type { StoreDb } from "../../store/StoreDb.ts";
import { reportSyncError } from "../../sync/syncAllProviders.ts";
import { showUnreadOnDock } from "../notifications/macNotes.ts";
import { queryUnreadInboxCount } from "./store/InboxQueries.ts";

const GATHER_MS = 2000;

/** Keeps the number on the Dock icon right while Airdust is closed. */
export class UnreadBadge {
  private readonly store: StoreDb;
  private shownCount: number | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(store: StoreDb) {
    this.store = store;
  }

  /** Counts shortly, so that what changes together is counted once. */
  noteChange(): void {
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      try {
        this.showCount();
      } catch (err) {
        reportSyncError("dock icon", err);
      }
    }, GATHER_MS);
  }

  stop(): void {
    clearTimeout(this.timer);
  }

  private showCount(): void {
    const unread = queryUnreadInboxCount(this.store.db);
    if (unread === this.shownCount) return;
    this.shownCount = unread;
    showUnreadOnDock(unread);
  }
}
