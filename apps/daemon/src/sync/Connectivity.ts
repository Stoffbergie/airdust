// @effect-diagnostics globalDate:off
import type { NetworkView } from "@airdust/contracts";

import { doesNetworkAnswer, type NetworkLink, readNetworkLink } from "../mac/networkLink.ts";
import { distrustChatLines } from "../modules/chat/sync/chatLines.ts";
import {
  forgetChatReach,
  hasChatAccountAnswered,
  pauseChatRequests,
  readChatReach,
} from "../modules/chat/sync/chatReach.ts";
import { recordStep } from "../modules/feedback/traceRecorder.ts";
import { forgetUnansweredPages } from "../modules/links/pagePreview.ts";
import {
  forgetTriedAccounts,
  holdForNetwork,
  listUntriedAccounts,
  lookForAnswers,
} from "../modules/outbox/waitingForNetwork.ts";
import { forgetUnansweredIcons } from "../modules/people/senderIconHttp.ts";
import { OwnPresence } from "../modules/presence/OwnPresence.ts";
import { readNetworkState, writeNetworkState } from "../store/networkState.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import {
  beginTimeAway,
  endTimeAway,
  forgetTimeAway,
  freezeTimeAwayEvents,
  readTimeAway,
} from "../store/timeAway.ts";

const ASK_AGAIN_MS = 60_000;
/** Going offline and stopping save it as well, so this only counts after a crash. */
const SAVE_AGAIN_MS = 15 * 60_000;
/** How long Mail gets to fetch what came in, once there is a connection and Mail is open. */
const MAIL_FETCH_MS = 20_000;

interface ConnectivityOptions {
  readonly store: StoreDb;
  readonly mode: "live" | "local-fixtures";
  readonly nowMs: () => number;
  readonly isWindowOpen: () => boolean;
  readonly onChanged: () => void;
  /** There is a connection again, so everything can be read and sent. */
  readonly onBack: () => void;
}

/**
 * Knows whether Airdust is offline and holds back the outbox while it is. Being on no network at
 * all is something macOS tells for free. A network that leads nowhere is noticed when no chat
 * account answers any more, and only then is the network itself asked, or now and then when there
 * are no chats. A bridge is asked first.
 */
export class Connectivity {
  /** What others see of the owner, who is only there while this Mac is. */
  readonly ownPresence: OwnPresence;
  private readonly options: ConnectivityOptions;
  private link: NetworkLink = "network";
  private addresses = "";
  private linkChanges = 0;
  private hasInternet = true;
  private hasNetworkAnswered = false;
  private askedAtMs = 0;
  private isCatchingUp = false;
  private isStayingOffline: boolean;
  private onlineSinceMs = performance.now();
  private mailReadFromMs = 0;
  private lastSyncedAt: number | undefined;
  private savedSyncedAt = 0;
  private backSince: number | undefined;
  private isStopped = false;

  constructor(options: ConnectivityOptions) {
    this.options = options;
    this.ownPresence = new OwnPresence({ ...options, isOffline: () => this.isOffline() });
    const stored = readNetworkState(options.store);
    this.isStayingOffline = stored.isStayingOffline;
    this.lastSyncedAt = stored.lastSyncedAt;
    if (options.mode === "live") this.follow(readNetworkLink());
    this.followPause();
    const pendingAway = readTimeAway(options.store);
    if (
      !this.isOffline() &&
      pendingAway !== undefined &&
      pendingAway.backAtMs === undefined &&
      options.mode === "live"
    ) {
      this.isCatchingUp = true;
      this.onlineSinceMs = performance.now();
    }
    this.passOn();
  }

  isOffline(): boolean {
    return this.isStayingOffline || this.link === "none" || !this.hasInternet;
  }

  /** Everything Apple Mail had at that moment was read. */
  noteMailRead(startedAtMs: number): void {
    this.mailReadFromMs = startedAtMs;
  }

  /** Whether what came in during a time offline was read. Mail fetches it once it is open. */
  isMailCaughtUp(mailOpenSinceMs: number): boolean {
    return this.mailReadFromMs >= Math.max(this.onlineSinceMs, mailOpenSinceMs) + MAIL_FETCH_MS;
  }

  view(): NetworkView {
    const reached = this.isCatchingUp ? "syncing" : "online";
    return {
      state: this.isOffline() ? "offline" : reached,
      isStayingOffline: this.isStayingOffline,
      lastSyncedAt: this.lastSyncedAt,
      backSince: this.backSince,
    };
  }

  /** What happened while there was no connection was looked at. */
  forgetTimeAway(expectedBackAt?: number): void {
    if (this.isCatchingUp || this.backSince === undefined) return;
    if (!forgetTimeAway(this.options.store, expectedBackAt)) return;
    this.backSince = undefined;
    this.options.onChanged();
  }

  /** Notices at once when this Mac joined, left or changed networks. */
  checkLink(): void {
    if (this.options.mode !== "live" || this.isStopped) return;
    const joined = readNetworkLink();
    const isSame = joined.link === this.link && joined.addresses === this.addresses;
    if (!isSame) this.change(() => this.follow(joined));
  }

  /** Notices a lost network at once, so that nothing new tries to go out. */
  holdOutboxWhileOffline(): void {
    this.checkLink();
    if (this.isOffline()) holdForNetwork(this.options.store);
  }

  /** Also finds out whether the network leads anywhere, when nothing answered on it. */
  async check(): Promise<void> {
    this.checkLink();
    if (this.options.mode !== "live" || this.link === "none" || this.isStayingOffline) return;
    const { linkChanges } = this;
    const hasInternet = await this.findInternet();
    if (this.isStopped || linkChanges !== this.linkChanges) return;
    if (hasInternet !== this.hasInternet) this.change(() => (this.hasInternet = hasInternet));
  }

  /**
   * Notices between passes that the network changed or, while offline, that it leads somewhere
   * again.
   */
  async noticeChange(): Promise<void> {
    if (this.isOffline()) await this.check();
    else this.checkLink();
  }

  /** The store closes now, so an answer that is still on its way changes nothing any more. */
  stop(): void {
    if (this.isStopped) return;
    this.isStopped = true;
    try {
      this.save();
    } catch (cause) {
      process.stderr.write(`[airdustd] could not save the last online moment: ${String(cause)}\n`);
    }
  }

  stayOffline(isStayingOffline: boolean): void {
    if (isStayingOffline === this.isStayingOffline) return;
    this.change(() => (this.isStayingOffline = isStayingOffline));
    this.save();
  }

  /** A pass is done. Ends catching up once everything that waited was tried as well. */
  noteSynced(startedAtMs: number, syncedAtMs: number = Date.now(), isComplete = true): void {
    if (this.isOffline()) return;
    const { isCatchingUp, onlineSinceMs } = this;
    if (isCatchingUp && (startedAtMs < onlineSinceMs || this.isStillSending())) return;
    this.isCatchingUp = false;
    if (isCatchingUp) freezeTimeAwayEvents(this.options.store);
    if (isComplete) {
      this.lastSyncedAt = Math.max(this.lastSyncedAt ?? 0, syncedAtMs);
    }
    if (isCatchingUp) this.options.onChanged();
    if ((this.lastSyncedAt ?? 0) - this.savedSyncedAt >= SAVE_AGAIN_MS) this.save();
  }

  /** What waits for a chat account that does not answer can wait longer than catching up takes. */
  private isStillSending(): boolean {
    return listUntriedAccounts(this.options.store).some(
      (id) => id.startsWith("mail:") || hasChatAccountAnswered(id),
    );
  }

  private async findInternet(): Promise<boolean> {
    const reach = readChatReach();
    if (reach === "answered") return true;
    const wasJustAsked = Date.now() - this.askedAtMs < ASK_AGAIN_MS;
    if (reach === "unasked" && this.hasInternet && wasJustAsked) return true;
    this.askedAtMs = Date.now();
    const { linkChanges } = this;
    const hasAnswered = await doesNetworkAnswer();
    if (linkChanges === this.linkChanges) this.hasNetworkAnswered ||= hasAnswered;
    return hasAnswered || !this.isSilenceMeaningful(reach);
  }

  /** Without chats, a network may just not let the page through that is asked for, until it did. */
  private isSilenceMeaningful(reach: ReturnType<typeof readChatReach>): boolean {
    return (
      reach === "silent" || !this.hasInternet || this.link === "bridge" || this.hasNetworkAnswered
    );
  }

  /** A new address on a network that led nowhere is no sign yet that it leads anywhere. */
  private follow({ link, addresses }: ReturnType<typeof readNetworkLink>): void {
    const isStillDead = this.link === "network" && !this.hasInternet;
    this.link = link;
    this.addresses = addresses;
    this.linkChanges += 1;
    forgetChatReach();
    distrustChatLines();
    this.hasInternet = link === "none" || (link === "network" && !isStillDead);
    this.hasNetworkAnswered = false;
    this.askedAtMs = 0;
  }

  private change(apply: () => void): void {
    const wasOffline = this.isOffline();
    apply();
    this.followPause();
    const isBack = wasOffline && !this.isOffline();
    if (isBack) {
      this.isCatchingUp = this.options.mode === "live";
      this.onlineSinceMs = performance.now();
      forgetTriedAccounts();
      forgetUnansweredIcons();
      forgetUnansweredPages();
    }
    if (this.isOffline() !== wasOffline) {
      recordStep({ kind: "network", name: wasOffline ? "online" : "offline" });
      this.passOn();
    }
    if (!wasOffline && this.isOffline()) this.save();
    this.options.onChanged();
    if (isBack) this.options.onBack();
  }

  /** Has the outbox wait or go on, and remembers since when. */
  private passOn(): void {
    const { store } = this.options;
    if (this.isOffline()) {
      beginTimeAway(store, this.lastSyncedAt);
      holdForNetwork(store, readTimeAway(store)?.fromMs);
    } else {
      lookForAnswers(store);
      endTimeAway(store);
    }
    this.backSince = readTimeAway(store)?.backAtMs;
  }

  /** On a network that leads nowhere the chats are still asked, to notice when it does again. */
  private followPause(): void {
    pauseChatRequests(this.isStayingOffline || this.link === "none");
  }

  private save(): void {
    const { isStayingOffline, lastSyncedAt } = this;
    writeNetworkState(this.options.store, { isStayingOffline, lastSyncedAt });
    this.savedSyncedAt = lastSyncedAt ?? 0;
  }
}
