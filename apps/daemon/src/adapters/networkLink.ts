// @effect-diagnostics nodeBuiltinImport:off
import * as NodeDnsPromises from "node:dns/promises";
import * as NodeOS from "node:os";

/** Networks that exist only inside this Mac or on top of another one, up without any connection. */
const INNER_NETWORK =
  /^(?:lo|utun|ipsec|awdl|llw|anpi|bridge|vmnet|vnic|feth|gif|stf|docker|br-|veth|tailscale)/;
const SELF_ASSIGNED_ADDRESS = /^(?:169\.254\.|fe80:)/i;
const KNOWN_NAME = "apple.com";
const LOOKUP = { timeout: 3000, tries: 1 };

/** Whether this Mac is on any network. Only asks macOS, so it costs nothing to ask often. */
export function hasNetworkLink(): boolean {
  return Object.entries(NodeOS.networkInterfaces()).some(
    ([name, addresses = []]) =>
      !INNER_NETWORK.test(name) &&
      addresses.some(({ internal, address }) => !internal && !SELF_ASSIGNED_ADDRESS.test(address)),
  );
}

/** Whether the network leads anywhere, asked with one small question to the network itself. */
export async function doesNetworkAnswer(): Promise<boolean> {
  try {
    const addresses = await new NodeDnsPromises.Resolver(LOOKUP).resolve4(KNOWN_NAME);
    return addresses.length > 0;
  } catch {
    return false;
  }
}
