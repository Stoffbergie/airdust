// @effect-diagnostics nodeBuiltinImport:off
import * as NodeDnsPromises from "node:dns/promises";
import type * as NodeHttps from "node:https";
import * as NodeNet from "node:net";

/** The one address a site is asked at, so that its name cannot lead elsewhere meanwhile. */
export interface PinnedAddress {
  readonly address: string;
  readonly family: 4 | 6;
}

const PRIVATE_V4_RANGES: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 0, 0, 255],
  [10, 10, 0, 255],
  [100, 100, 64, 127],
  [127, 127, 0, 255],
  [169, 169, 254, 254],
  [172, 172, 16, 31],
  [192, 192, 168, 168],
  [198, 198, 18, 19],
  [224, 255, 0, 255],
];

function isPrivateIpv4(ip: string): boolean {
  const octets = ip.split(".").map(Number);
  if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a = 0, b = 0] = octets;
  return PRIVATE_V4_RANGES.some(
    ([aMin, aMax, bMin, bMax]) => a >= aMin && a <= aMax && b >= bMin && b <= bMax,
  );
}

function isPrivateIp(ip: string): boolean {
  const version = NodeNet.isIP(ip);
  if (version === 4) return isPrivateIpv4(ip);
  if (version !== 6) return true;
  const lower = ip.toLowerCase();
  const privatePrefixes = ["fc", "fd", "fe8", "fe9", "fea", "feb", "ff", "::ffff:"];
  return lower === "::1" || lower === "::" || privatePrefixes.some((p) => lower.startsWith(p));
}

/** Finds where a site is. Nothing for one on this Mac or on its own network. */
export async function resolvePublicAddress(host: string): Promise<PinnedAddress | null> {
  if (NodeNet.isIP(host) !== 0) return null;
  try {
    const records = await NodeDnsPromises.lookup(host, { all: true });
    if (records.length === 0 || records.some((r) => isPrivateIp(r.address))) {
      return null;
    }
    const preferred = records.find((r) => r.family === 4) ?? records[0];
    if (preferred === undefined) return null;
    return { address: preferred.address, family: preferred.family === 6 ? 6 : 4 };
  } catch {
    return null;
  }
}

/** Answers every lookup of a request with the address that was checked. */
export function createPinnedLookup(
  pinned: PinnedAddress,
): NonNullable<NodeHttps.RequestOptions["lookup"]> {
  return (_hostname, options, callback) => {
    if (typeof options === "object" && options.all === true) {
      callback(null, [{ address: pinned.address, family: pinned.family }]);
      return;
    }
    callback(null, pinned.address, pinned.family);
  };
}
