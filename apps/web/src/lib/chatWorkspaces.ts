import type { ChatChannel } from "./workspaceTypes.ts";

interface WorkspaceChannelGroup {
  readonly key: string;
  readonly name: string;
  readonly channels: Array<ChatChannel>;
}

/** Groups channels under the team or workspace they belong to. */
export function groupChannelsByWorkspace(
  channels: ReadonlyArray<ChatChannel>,
): ReadonlyArray<WorkspaceChannelGroup> {
  const groups = new Map<string, WorkspaceChannelGroup>();
  for (const channel of channels) {
    const key = `${channel.accountId}:${channel.workspaceName}`;
    const group = groups.get(key) ?? { key, name: channel.workspaceName, channels: [] };
    group.channels.push(channel);
    groups.set(key, group);
  }
  return [...groups.values()];
}
