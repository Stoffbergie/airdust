// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";

const ZONE_DIRECTORY = "/zoneinfo/";

function readZoneName(localtimePath: string): string | undefined {
  try {
    const target = NodeFS.readlinkSync(localtimePath);
    const start = target.indexOf(ZONE_DIRECTORY);
    return start === -1 ? undefined : target.slice(start + ZONE_DIRECTORY.length);
  } catch {
    return undefined;
  }
}

/**
 * Node keeps the time zone it started with. This follows the computer to a new one, so days and
 * times stay right after travelling. A zone set through `TZ` at launch is left alone.
 */
export class SystemTimeZone {
  private readonly localtimePath: string;
  private readonly fixedAtLaunch = process.env["TZ"] !== undefined;
  private zone: string | undefined;

  constructor(localtimePath = "/etc/localtime") {
    this.localtimePath = localtimePath;
    this.zone = readZoneName(localtimePath);
  }

  followChange(): boolean {
    if (this.fixedAtLaunch) return false;
    const current = readZoneName(this.localtimePath);
    if (current === undefined || current === this.zone) return false;
    this.zone = current;
    process.env["TZ"] = current;
    return true;
  }
}
