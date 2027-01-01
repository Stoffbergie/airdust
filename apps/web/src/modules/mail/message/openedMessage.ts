import { useState } from "react";

import type { MailThreadMessage } from "@airdust/contracts";
import { findShownMessage, rowIdOfShownMessage } from "@airdust/shared/mail/mailMessageId";

/**
 * Finds the message that was opened or that a reply was started on by the id it had then, a link's
 * without the ending. It is followed from there, also when it moves or when Mail fills in its
 * sender or Message-ID, which changes its id.
 */
export function useFollowedMessage(
  messages: ReadonlyArray<MailThreadMessage>,
  id: string | null | undefined,
): MailThreadMessage | undefined {
  const [followed, setFollowed] = useState<{
    readonly id: typeof id;
    readonly message: MailThreadMessage;
  }>();
  const last = followed?.id === id ? followed?.message : undefined;
  const found =
    findShownMessage(messages, last?.id ?? id ?? "") ??
    messages.find((message) =>
      last === undefined
        ? rowIdOfShownMessage(message.id) === id
        : rowIdOfShownMessage(message.id) === rowIdOfShownMessage(last.id) &&
          message.createdAt === last.createdAt,
    );
  if (found !== undefined && found !== last) setFollowed({ id, message: found });
  return found;
}
