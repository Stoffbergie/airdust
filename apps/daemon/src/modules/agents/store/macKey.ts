// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import type { AgentKeyProblem } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import type { MacKeyState } from "./connectionMac.ts";

const NO_MAC_KEY_MESSAGES: Record<AgentKeyProblem, string> = {
  unreadable: "Airdust cannot read its key in the Mac’s Keychain, so agents are paused.",
  missing: "Airdust’s key in the Mac’s Keychain is gone, so agents are paused.",
  conflict: "Airdust found two different keys on this Mac, so agents are paused.",
};

/** Returns the key, or refuses the action that needs it. */
export function requireMacKeySecret(macKey: MacKeyState): string {
  if ("problem" in macKey) throw new KnownFailure(NO_MAC_KEY_MESSAGES[macKey.problem]);
  return macKey.secret;
}

/** Signs something with the key. */
export function computeHmac(secret: string, payload: string): string {
  return NodeCrypto.createHmac("sha256", secret).update(payload).digest("hex");
}

/** Whether something was signed with the key. */
export function isSignedWith(secret: string, payload: string, hmac: string): boolean {
  const left = Buffer.from(computeHmac(secret, payload), "hex");
  const right = Buffer.from(hmac, "hex");
  return left.length === right.length && NodeCrypto.timingSafeEqual(left, right);
}
