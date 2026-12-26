// @effect-diagnostics nodeBuiltinImport:off globalFetch:off
import * as NodeOS from "node:os";

/** Networks that exist only inside this Mac or on top of another one, up without any connection. */
const INNER_NETWORK =
  /^(?:lo|utun|ipsec|awdl|llw|anpi|vmnet|vnic|feth|gif|stf|docker|br-|veth|tailscale)/;
/** Leads to another computer over a cable, or only to a virtual machine on this Mac. */
const BRIDGE = /^bridge/;
const SELF_ASSIGNED_ADDRESS = /^(?:169\.254\.|fe80:)/i;
const KNOWN_PAGE = "https://www.apple.com/library/test/success.html";
const ANSWER_MS = 5000;

/** What this Mac is on. Whether a bridge leads anywhere can only be found out by asking. */
export type NetworkLink = "network" | "bridge" | "none";

/** Reads whether this Mac is on any network. Only asks macOS, so it costs nothing to ask often. */
export function readNetworkLink(): NetworkLink {
  const names = Object.entries(NodeOS.networkInterfaces())
    .filter(([name]) => !INNER_NETWORK.test(name))
    .filter(([, addresses = []]) =>
      addresses.some(({ internal, address }) => !internal && !SELF_ASSIGNED_ADDRESS.test(address)),
    )
    .map(([name]) => name);
  if (names.some((name) => !BRIDGE.test(name))) return "network";
  return names.length > 0 ? "bridge" : "none";
}

/**
 * Whether the network leads to the internet. Asks for a page over a secure connection, as the
 * sign-in page of a Wi-Fi network answers everything else.
 */
export async function doesNetworkAnswer(): Promise<boolean> {
  try {
    await fetch(KNOWN_PAGE, {
      method: "HEAD",
      redirect: "manual",
      signal: AbortSignal.timeout(ANSWER_MS),
    });
    return true;
  } catch {
    return false;
  }
}
