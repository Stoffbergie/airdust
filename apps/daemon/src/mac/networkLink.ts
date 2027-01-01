// @effect-diagnostics nodeBuiltinImport:off globalFetch:off
import * as NodeOS from "node:os";

import { isCertificateUntrusted } from "../modules/chat/messages/chatSendFailure.ts";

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

interface JoinedNetworks {
  readonly link: NetworkLink;
  /** Differs from one network to the next. IPv6 is left out, as macOS changes those by itself. */
  readonly addresses: string;
}

/** Reads which networks this Mac is on. Only asks macOS, so it costs nothing to ask often. */
export function readNetworkLink(): JoinedNetworks {
  const joined = Object.entries(NodeOS.networkInterfaces())
    .filter(([name]) => !INNER_NETWORK.test(name))
    .flatMap(([name, addresses = []]) => addresses.map((entry) => ({ name, ...entry })))
    .filter(({ internal, address }) => !internal && !SELF_ASSIGNED_ADDRESS.test(address));
  const addresses = joined
    .filter(({ address }) => !address.includes(":"))
    .map(({ name, address }) => `${name} ${address}`)
    .join();
  if (joined.some(({ name }) => !BRIDGE.test(name))) return { link: "network", addresses };
  return { link: joined.length > 0 ? "bridge" : "none", addresses };
}

/**
 * Whether the network leads to the internet. Asks for a page over a secure connection, as the
 * sign-in page of a Wi-Fi network answers everything else. Apple Mail trusts the certificate of a
 * company network that Airdust does not know, so that one leads somewhere. An outage of the page
 * itself is an answer too, unless told otherwise.
 */
export async function doesNetworkAnswer({
  page = KNOWN_PAGE,
  countsOutages = true,
} = {}): Promise<boolean> {
  try {
    const { status } = await fetch(page, {
      method: "HEAD",
      redirect: "manual",
      signal: AbortSignal.timeout(ANSWER_MS),
    });
    return countsOutages || status < 500;
  } catch (err) {
    return isCertificateUntrusted(err);
  }
}
