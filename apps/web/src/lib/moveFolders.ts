import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { MailMoveFolder, MailMoveFolders } from "@airdust/contracts";

/** Where to move a conversation: to a folder there is, or to one that is made for it. */
export type ChosenFolder =
  | { readonly name: string; readonly folderId: string }
  | { readonly name: string; readonly newFolderName: string };

/** The folders a conversation can go to. Undefined while they are being read. */
export function useMoveFolders(inboxId: string): MailMoveFolders | undefined {
  const [answer, setAnswer] = useState<MailMoveFolders>();
  useEffect(() => {
    let isCurrent = true;
    callDaemonRpc<MailMoveFolders>("mail.listMoveFolders", { inboxId }).then(
      (folders) => {
        if (isCurrent) setAnswer(folders);
      },
      () => {
        if (isCurrent) setAnswer({ unavailable: "The folders could not be read", folders: [] });
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [inboxId]);
  return answer;
}

/** Finds the folders whose name has what was typed in it. */
export function findFolders(
  folders: ReadonlyArray<MailMoveFolder>,
  query: string,
): ReadonlyArray<MailMoveFolder> {
  const wanted = query.trim().toLowerCase();
  return folders.filter((folder) => folder.name.toLowerCase().includes(wanted));
}

/** Says who already has mail in a folder, as in "3 from Annelie". */
export function describeFamiliar({ familiar }: MailMoveFolder): string | undefined {
  if (familiar === undefined) return undefined;
  const [firstName = familiar.name] = familiar.name.split(" ");
  return `${String(familiar.count)} from ${firstName}`;
}
