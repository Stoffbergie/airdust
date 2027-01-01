import { useCallback, useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { InboxItemView } from "@airdust/contracts";

import type { MailFolderSelection } from "../../../workspace/workspaceTypes.ts";

const PAGE_SIZE = 150;

/** Whether a mail folder has been read; an empty folder is only empty once it is ready. */
export type MailFolderStatus = "loading" | "ready" | "failed";

interface FolderLoad {
  readonly key: string;
  readonly limit: number;
  readonly attempt: number;
  readonly revision: number;
  readonly status: MailFolderStatus;
  readonly items: ReadonlyArray<InboxItemView>;
}

/** Reads the open mail folder page by page, newest first, and again whenever mail changes. */
export function useMailFolder(folder: MailFolderSelection | null, revision: number) {
  const key = folder === null ? "" : [folder.role, folder.accountId, folder.folderId].join(":");
  const [page, setPage] = useState({ key, limit: PAGE_SIZE, attempt: 0 });
  const [loaded, setLoaded] = useState<FolderLoad>({
    key: "",
    limit: 0,
    attempt: 0,
    revision: -1,
    status: "loading",
    items: [],
  });
  const limit = page.key === key ? page.limit : PAGE_SIZE;
  const { attempt } = page;

  useEffect(() => {
    if (folder === null) return;
    let active = true;
    void callDaemonRpc<ReadonlyArray<InboxItemView>>("mail.listFolder", {
      role: folder.role,
      accountId: folder.accountId,
      folderId: folder.folderId,
      limit,
    })
      .then((items) => {
        if (active) setLoaded({ key, limit, attempt, revision, status: "ready", items });
      })
      .catch(() => {
        if (!active) return;
        setLoaded((prev) =>
          prev.key === key && prev.items.length > 0
            ? { ...prev, attempt, status: "failed" }
            : { key, limit, attempt, revision, status: "failed", items: [] },
        );
      });
    return () => {
      active = false;
    };
  }, [folder, key, limit, attempt, revision]);

  const isCurrent = loaded.key === key;
  const isRetrying = loaded.status === "failed" && loaded.attempt !== attempt;
  const hasMore = isCurrent && loaded.limit === limit && loaded.items.length >= limit;
  const loadMore = useCallback(() => {
    if (hasMore) setPage((prev) => ({ ...prev, key, limit: limit + PAGE_SIZE }));
  }, [hasMore, key, limit]);

  return {
    items: isCurrent ? loaded.items : [],
    status: isCurrent && !isRetrying ? loaded.status : ("loading" as const),
    loadMore,
    retry: () => setPage((prev) => ({ key, limit, attempt: prev.attempt + 1 })),
  };
}
