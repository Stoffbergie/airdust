// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import type { ChatSourceId } from "@airdust/contracts";

/**
 * Id the provider stores with a sent message. It is the same every time one outbox row is sent, so
 * a message whose confirmation got lost can be recognised when it comes back.
 */
export function buildChatClientMessageId(source: ChatSourceId, outboxId: string): string {
  const digest = NodeCrypto.createHash("sha256").update(outboxId).digest();
  if (source === "teams") return String(digest.readBigUInt64BE(0) >> 1n);
  const hex = digest.toString("hex");
  const variant = `${hex.slice(12, 15)}-a${hex.slice(15, 18)}`;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${variant}-${hex.slice(18, 30)}`;
}
