import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import type { AttachedFileItem } from "../../workspace/workspaceTypes.ts";
import type { RecentFile } from "./outgoingFiles.ts";

const NONE: ReadonlyArray<RecentFile> = [];

/** The last files sent from one account, looked up each time they are about to be shown. */
export function useRecentFiles(
  accountId: string | undefined,
  isShown: boolean,
): ReadonlyArray<RecentFile> {
  const [found, setFound] = useState(NONE);
  useEffect(() => {
    if (!isShown || accountId === undefined) return undefined;
    let isCurrent = true;
    const load = async () => {
      const files = await callDaemonRpc<ReadonlyArray<AttachedFileItem>>("mail.listRecentFiles", {
        accountId,
      }).catch(() => []);
      if (isCurrent) setFound(files.map((file) => ({ ...file, accountId })));
    };
    void load();
    return () => {
      isCurrent = false;
    };
  }, [accountId, isShown]);
  return found.some((file) => file.accountId !== accountId) ? NONE : found;
}
