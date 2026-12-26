import { useEffect, useMemo, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type {
  NewChatDirectoryView,
  NewChatPersonOption,
  NewChatTargetOption,
} from "@airdust/contracts";

import type { ChatChannel, DirectMessageThread } from "./workspaceTypes.ts";

function buildInitialNewChatDirectory(
  directMessages: ReadonlyArray<DirectMessageThread>,
  channels: ReadonlyArray<ChatChannel>,
): NewChatDirectoryView {
  const people: Array<NewChatPersonOption> = [];
  for (const dm of directMessages) {
    if (dm.isGroup) continue;
    const personId = (dm.email ?? dm.name).toLowerCase();
    const target: NewChatTargetOption = {
      accountId: dm.accountId,
      source: dm.source,
      workspaceName: dm.workspaceName,
      personId,
      dmId: dm.id,
    };
    const match = people.find(
      (existing) =>
        !existing.targets.some((t) => t.accountId === dm.accountId) &&
        existing.name.toLowerCase() === dm.name.toLowerCase(),
    );
    if (match === undefined) {
      people.push({
        id: `${dm.accountId}:${personId}`,
        name: dm.name,
        email: dm.email?.includes("@") ? dm.email : undefined,
        initials: dm.initials,
        tint: dm.tint,
        avatarUrl: dm.avatarUrl,
        presence: dm.presence,
        targets: [target],
      });
    } else {
      people[people.indexOf(match)] = { ...match, targets: [...match.targets, target] };
    }
  }
  return {
    people,
    channels: channels.map((ch) => ({
      id: ch.id,
      accountId: ch.accountId,
      source: ch.source,
      workspaceName: ch.workspaceName,
      name: ch.name,
      isGroup: false,
      memberCount: ch.memberCount,
      memberPersonIds: [],
    })),
  };
}

/** Loads the daemon New chat directory, seeding immediately from the sidebar lists. */
export function useNewChatDirectory(
  directMessages: ReadonlyArray<DirectMessageThread>,
  channels: ReadonlyArray<ChatChannel>,
): NewChatDirectoryView {
  const fallback = useMemo(
    () => buildInitialNewChatDirectory(directMessages, channels),
    [channels, directMessages],
  );
  const [loaded, setLoaded] = useState<NewChatDirectoryView | null>(null);
  useEffect(() => {
    let alive = true;
    void callDaemonRpc<NewChatDirectoryView>("chat.listNewChatOptions", {})
      .then((result) => {
        if (alive) setLoaded(result);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return loaded ?? fallback;
}
