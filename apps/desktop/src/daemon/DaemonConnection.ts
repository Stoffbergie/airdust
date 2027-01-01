import { type DaemonEndpoint, ensureDaemonRunning } from "./daemonProcess.ts";
import { shareOwnerSigns } from "./ownerSigns.ts";

const RECOVERY_INTERVAL_MS = 10_000;

/** Holds the way to reach the local daemon, and starts it again when it stopped while in use. */
export class DaemonConnection {
  private readonly paths: Parameters<typeof ensureDaemonRunning>[0];
  private endpoint: DaemonEndpoint | null = null;
  private opening: Promise<void> = Promise.resolve();
  private recovering = false;
  private lastRecoveryAtMs = Number.NEGATIVE_INFINITY;

  constructor(paths: Parameters<typeof ensureDaemonRunning>[0]) {
    this.paths = paths;
  }

  current(): DaemonEndpoint | null {
    return this.endpoint;
  }

  open(): Promise<void> {
    this.opening = ensureDaemonRunning(this.paths).then((endpoint) => {
      this.endpoint = endpoint;
      shareOwnerSigns(endpoint);
    });
    return this.opening;
  }

  /** The way to reach the daemon, after waiting for one that is still starting. */
  async reach(): Promise<DaemonEndpoint | null> {
    if (this.endpoint === null) await this.opening.catch(() => undefined);
    return this.endpoint;
  }

  /** Called when a request found no daemon or was refused by one that replaced ours. */
  async recover(): Promise<void> {
    if (this.recovering || performance.now() - this.lastRecoveryAtMs < RECOVERY_INTERVAL_MS) return;
    this.recovering = true;
    try {
      await this.open();
    } catch (err) {
      process.stderr.write(`airdustd could not be restarted: ${String(err)}\n`);
    } finally {
      this.recovering = false;
      this.lastRecoveryAtMs = performance.now();
    }
  }
}
