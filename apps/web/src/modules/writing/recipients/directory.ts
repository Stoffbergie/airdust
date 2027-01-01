import { useEffect, useMemo, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { NewChatDirectoryView } from "@airdust/contracts";

import type { ContactSuggestionView } from "../../../workspace/workspaceTypes.ts";
import { listRecipients, type Recipient } from "./recipients.ts";

const NOBODY_YET: NewChatDirectoryView = { people: [], channels: [], mailed: [] };

/** What was loaded last, so that the next window has its people in the first frame. */
let lastLoaded: NewChatDirectoryView | undefined;

/** Everyone a new message can go to. */
export interface Everyone {
  readonly recipients: ReadonlyArray<Recipient>;
  readonly hasMail: boolean;
  readonly state: "loading" | "loaded" | "failed";
}

/** Lists everyone a new message can go to, as known last until the daemon answers. */
export function useEveryone(
  contacts: ReadonlyArray<ContactSuggestionView>,
  hasMail: boolean,
): Everyone {
  const [directory, setDirectory] = useState(lastLoaded);
  const [hasFailed, setHasFailed] = useState(false);
  useEffect(() => {
    let isShown = true;
    void callDaemonRpc<NewChatDirectoryView>("chat.listNewChatOptions", {})
      .then((loaded) => {
        lastLoaded = loaded;
        if (isShown) setDirectory(loaded);
      })
      .catch(() => {
        if (isShown) setHasFailed(true);
      });
    return () => {
      isShown = false;
    };
  }, []);
  const recipients = useMemo(
    () => listRecipients({ directory: directory ?? NOBODY_YET, contacts, hasMail }),
    [directory, contacts, hasMail],
  );
  const missing = hasFailed ? "failed" : "loading";
  return { recipients, hasMail, state: directory === undefined ? missing : "loaded" };
}
