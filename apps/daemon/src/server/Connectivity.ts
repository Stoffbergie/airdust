// @effect-diagnostics globalDate:off
import type { NetworkView } from "@airdust/contracts";

import {
  forgetChatReach,
  hasChatAccountAnswered,
  pauseChatRequests,
  readChatReach,
} from "../adapters/chatReach.ts";
import { doesNetworkAnswer, type NetworkLink, readNetworkLink } from "../adapters/networkLink.ts";
import {
  forgetTriedAccounts,
  holdForNetwork,
  listUntriedAccounts,
  lookForAnswers,
} from "../outbox/waitingForNetwork.ts";
import { readNetworkState, writeNetworkState } from "../store/networkState.ts";
import type { StoreDb } from "../store/StoreDb.ts";

const ASK_AGAIN_MS = 60_000;
const SAVE_AGAIN_MS = 60_000;
/** How long Mail gets to fetch what came in, once there is a connection and Mail is open. */
const MAIL_FETCH_MS = 20_000;

interface ConnectivityOptions {
  readonly store: StoreDb;
  readonly mode: "live" | "local-fixtures";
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
  private savedAtMs = 0;

  constructor(options: ConnectivityOptions) {
    this.options = options;
    const stored = readNetworkState(options.store);
    this.isStayingOffline = stored.isStayingOffline;
    this.lastSyncedAt = stored.lastSyncedAt;
    if (options.mode === "live") this.follow(readNetworkLink());
    this.followPause();
    if (this.isOffline()) holdForNetwork(options.store);
    else lookForAnswers(options.store);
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
    };
  }

  /** Notices at once when this Mac joined, left or changed networks. */
  checkLink(): void {
    if (this.options.mode !== "live") return;
    const joined = readNetworkLink();
    const isSame = joined.link === this.link && joined.addresses === this.addresses;
    if (!isSame) this.change(() => this.follow(joined));
  }

  /** Also finds out whether the network leads anywhere, when nothing answered on it. */
  async check(): Promise<void> {
    this.checkLink();
    if (this.options.mode !== "live" || this.link === "none" || this.isStayingOffline) return;
    const { linkChanges } = this;
    const hasInternet = await this.findInternet();
    if (linkChanges !== this.linkChanges) return;
    if (hasInternet !== this.hasInternet) this.change(() => (this.hasInternet = hasInternet));
  }

  stayOffline(isStayingOffline: boolean): void {
    if (isStayingOffline === this.isStayingOffline) return;
    this.change(() => (this.isStayingOffline = isStayingOffline));
    this.save();
  }

  /** A pass is done. Ends catching up once everything that waited was tried as well. */
  noteSynced(startedAtMs: number): void {
    if (this.isOffline()) return;
    const { isCatchingUp, onlineSinceMs } = this;
    if (isCatchingUp && (startedAtMs < onlineSinceMs || this.isStillSending())) return;
    this.isCatchingUp = false;
    this.lastSyncedAt = Date.now();
    if (Date.now() - this.savedAtMs >= SAVE_AGAIN_MS) this.save();
    if (isCatchingUp) this.options.onChanged();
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
    return reach === "silent" || !this.hasInternet || this.hasNetworkAnswered;
  }

  private follow({ link, addresses }: ReturnType<typeof readNetworkLink>): void {
    this.link = link;
    this.addresses = addresses;
    this.linkChanges += 1;
    forgetChatReach();
    this.hasInternet = link !== "bridge";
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
      lookForAnswers(this.options.store);
    }
    if (!wasOffline && this.isOffline()) {
      holdForNetwork(this.options.store);
      this.save();
    }
    this.options.onChanged();
    if (isBack) this.options.onBack();
  }

  /** On a network that leads nowhere the chats are still asked, to notice when it does again. */
  private followPause(): void {
    pauseChatRequests(this.isStayingOffline || this.link === "none");
  }

  private save(): void {
    const { isStayingOffline, lastSyncedAt } = this;
    this.savedAtMs = Date.now();
    writeNetworkState(this.options.store, { isStayingOffline, lastSyncedAt });
  }
}
