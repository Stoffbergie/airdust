// @effect-diagnostics globalDate:off
import type { NetworkView } from "@airdust/contracts";

import { isEveryChatSilent, pauseChatRequests } from "../adapters/chatReach.ts";
import { doesNetworkAnswer, type NetworkLink, readNetworkLink } from "../adapters/networkLink.ts";
import { holdForNetwork, releaseFromNetwork } from "../outbox/waitingForNetwork.ts";
import { readNetworkState, writeNetworkState } from "../store/networkState.ts";
import type { StoreDb } from "../store/StoreDb.ts";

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
 * account answers any more, and only then is the network itself asked. A bridge is asked first.
 */
export class Connectivity {
  private readonly options: ConnectivityOptions;
  private link: NetworkLink = "network";
  private hasInternet = true;
  private isCatchingUp = false;
  private isStayingOffline: boolean;
  private lastSyncedAt: number | undefined;

  constructor(options: ConnectivityOptions) {
    this.options = options;
    const stored = readNetworkState(options.store);
    this.isStayingOffline = stored.isStayingOffline;
    this.lastSyncedAt = stored.lastSyncedAt;
    if (options.mode === "live") this.follow(readNetworkLink());
    this.followPause();
    if (this.isOffline()) holdForNetwork(options.store);
    else releaseFromNetwork(options.store);
  }

  isOffline(): boolean {
    return this.isStayingOffline || this.link === "none" || !this.hasInternet;
  }

  view(): NetworkView {
    const reached = this.isCatchingUp ? "syncing" : "online";
    return {
      state: this.isOffline() ? "offline" : reached,
      isStayingOffline: this.isStayingOffline,
      lastSyncedAt: this.lastSyncedAt,
    };
  }

  /** Notices at once when this Mac joined or left a network. */
  checkLink(): void {
    if (this.options.mode !== "live") return;
    const link = readNetworkLink();
    if (link !== this.link) this.change(() => this.follow(link));
  }

  /** Also finds out whether the network leads anywhere, when nothing answered on it. */
  async check(): Promise<void> {
    this.checkLink();
    if (this.options.mode !== "live" || this.link === "none" || this.isStayingOffline) return;
    const isInDoubt = isEveryChatSilent() || (this.link === "bridge" && !this.hasInternet);
    const hasInternet = !isInDoubt || (await doesNetworkAnswer());
    if (hasInternet !== this.hasInternet) this.change(() => (this.hasInternet = hasInternet));
  }

  stayOffline(isStayingOffline: boolean): void {
    if (isStayingOffline === this.isStayingOffline) return;
    this.change(() => {
      this.isStayingOffline = isStayingOffline;
      this.follow(this.link);
    });
    this.save();
  }

  /** Everything was read and sent once, which ends catching up after a time offline. */
  noteSynced(): void {
    if (this.isOffline() || isEveryChatSilent()) return;
    this.lastSyncedAt = Date.now();
    if (!this.isCatchingUp) return;
    this.isCatchingUp = false;
    this.options.onChanged();
  }

  private follow(link: NetworkLink): void {
    this.link = link;
    this.hasInternet = link !== "bridge";
  }

  private change(apply: () => void): void {
    const wasOffline = this.isOffline();
    apply();
    this.followPause();
    const isOffline = this.isOffline();
    if (isOffline === wasOffline) return;
    this.isCatchingUp = !isOffline && this.options.mode === "live";
    if (isOffline) {
      holdForNetwork(this.options.store);
      this.save();
    } else {
      releaseFromNetwork(this.options.store);
    }
    this.options.onChanged();
    if (!isOffline) this.options.onBack();
  }

  /** On a network that leads nowhere the chats are still asked, to notice when it does again. */
  private followPause(): void {
    pauseChatRequests(this.isStayingOffline || this.link === "none");
  }

  private save(): void {
    const { isStayingOffline, lastSyncedAt } = this;
    writeNetworkState(this.options.store, { isStayingOffline, lastSyncedAt });
  }
}
