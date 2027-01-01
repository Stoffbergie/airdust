import { useEffect, useRef, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { MailThreadMessage } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";

const READ_AT_ONCE = 40;

function splitInGroups(
  mails: ReadonlyArray<MailThreadMessage>,
): ReadonlyArray<ReadonlyArray<MailThreadMessage>> {
  const count = Math.ceil(mails.length / READ_AT_ONCE);
  return Array.from({ length: count }, (_, index) =>
    mails.slice(index * READ_AT_ONCE, (index + 1) * READ_AT_ONCE),
  );
}

async function loadWhole(
  inboxId: string,
  mails: ReadonlyArray<MailThreadMessage>,
): Promise<ReadonlyArray<MailThreadMessage>> {
  const missing = mails.filter((mail) => mail.isDeferred === true);
  if (missing.length === 0) return mails;
  const loaded = await callDaemonRpc<ReadonlyArray<MailThreadMessage>>("mail.getMessages", {
    inboxId,
    messageIds: missing.map((mail) => mail.id),
  });
  if (loaded.length < missing.length)
    throw new KnownFailure("A mail of this conversation could not be read");
  const loadedById = new Map(loaded.map((mail) => [mail.id, mail]));
  return mails.map((mail) => loadedById.get(mail.id) ?? mail);
}

/** Reads the text of mails that came without it, a group at a time. Undefined until all are in. */
export function useWholeMails(
  inboxId: string,
  mails: ReadonlyArray<MailThreadMessage>,
  onFailed: (reason: unknown) => void,
): ReadonlyArray<MailThreadMessage> | undefined {
  const [read, setRead] = useState<{
    readonly of: ReadonlyArray<MailThreadMessage>;
    readonly whole: ReadonlyArray<MailThreadMessage>;
  }>();
  const onFailedRef = useRef(onFailed);
  useEffect(() => {
    onFailedRef.current = onFailed;
  }, [onFailed]);

  useEffect(() => {
    let isCurrent = true;
    const groups = splitInGroups(mails).map((group) => loadWhole(inboxId, group));
    Promise.all(groups).then(
      (whole) => {
        if (isCurrent) setRead({ of: mails, whole: whole.flat() });
      },
      (reason: unknown) => {
        if (isCurrent) onFailedRef.current(reason);
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [inboxId, mails]);

  return read?.of === mails ? read.whole : undefined;
}
