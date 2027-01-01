import type { ChatPersonToMention } from "@airdust/contracts";
import { buildSenderVisual } from "@airdust/shared/people/senderVisual";

/** People of a workspace a message can name together, such as `@design-team` in Slack. */
export interface MentionGroup {
  readonly id: string;
  readonly handle: string;
  /** The workspace it is of, or the organisation. */
  readonly teamId: string;
}

/** By account, then by the workspace they were read from. Read again after a start. */
const groupsByAccount = new Map<string, Map<string | undefined, ReadonlyArray<MentionGroup>>>();

export function rememberMentionGroups(
  accountId: string,
  workspaceTeamId: string | undefined,
  groups: ReadonlyArray<MentionGroup>,
): void {
  const byWorkspace = groupsByAccount.get(accountId) ?? new Map();
  if (workspaceTeamId !== undefined) byWorkspace.delete(undefined);
  groupsByAccount.set(accountId, byWorkspace.set(workspaceTeamId, groups));
}

/**
 * Lists the groups a message in a channel of this workspace can name, by what Slack calls them. A
 * channel whose workspace is not known has those of the only one there is.
 */
export function listGroupsToMention(
  accountId: string,
  workspaceTeamId: string | undefined,
): ReadonlyArray<ChatPersonToMention> {
  const byWorkspace = groupsByAccount.get(accountId) ?? new Map();
  const byId = new Map<string, MentionGroup>();
  for (const group of [...byWorkspace.values()].flat()) byId.set(group.id, group);
  const isOnlyWorkspace = workspaceTeamId === undefined && byWorkspace.size === 1;
  const isThere = ({ teamId }: MentionGroup) =>
    isOnlyWorkspace || teamId === workspaceTeamId || teamId.startsWith("E");
  return [...byId.values()]
    .filter(isThere)
    .map(({ id, handle }) => ({
      id: id.toLowerCase(),
      name: handle,
      ...buildSenderVisual(handle),
    }))
    .toSorted((a, b) => a.name.localeCompare(b.name));
}
