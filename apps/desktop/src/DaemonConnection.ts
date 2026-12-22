// @effect-diagnostics globalDate:off
import { type DaemonEndpoint, ensureDaemonRunning } from "./daemonProcess.ts";

const RECOVERY_INTERVAL_MS = 10_000;

/** Holds the way to reach the local daemon, and starts it again when it stopped while in use. */
export class DaemonConnection {
  private readonly paths: Parameters<typeof ensureDaemonRunning>[0];
  private endpoint: DaemonEndpoint | null = null;
  private recovering = false;
  private lastRecoveryAtMs = 0;

  constructor(paths: Parameters<typeof ensureDaemonRunning>[0]) {
    this.paths = paths;
  }

  current(): DaemonEndpoint | null {
    return this.endpoint;
  }

  async open(): Promise<void> {
    this.endpoint = await ensureDaemonRunning(this.paths);
  }

  /** Called when a request found no daemon or was refused by one that replaced ours. */
  async recover(): Promise<void> {
    if (this.recovering || Date.now() - this.lastRecoveryAtMs < RECOVERY_INTERVAL_MS) return;
    this.recovering = true;
    try {
      await this.open();
    } catch (err) {
      process.stderr.write(`airdustd could not be restarted: ${String(err)}\n`);
    } finally {
      this.recovering = false;
      this.lastRecoveryAtMs = Date.now();
    }
  }
}
