import { useState } from "react";

import type { MailThreadMessage } from "@airdust/contracts";
import { isUnreadAddress } from "@airdust/shared/mail/automaticMail";

import { isTied, type SavedReply } from "../../writing/drafts/savedDrafts.ts";

/**
 * Whether nobody may read a reply to this mail and none was started, so that its box can wait until
 * asked for. The address of the sender tells until the mail has loaded.
 */
export function useIsReplyUnread(
  reply: SavedReply,
  loaded: MailThreadMessage | undefined,
  senderEmail: string | undefined,
): boolean {
  const [wasStarted, setWasStarted] = useState(false);
  const isOnlySetAside = reply.setAside !== undefined && isTied(reply.setAside);
  if (!wasStarted && (isTied(reply) || isOnlySetAside)) setWasStarted(true);
  return !wasStarted && (loaded?.replyTargets?.isSendOnly ?? isUnreadAddress(senderEmail ?? ""));
}
