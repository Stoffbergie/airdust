import type { ChatPersonToMention } from "@airdust/contracts";
import { buildSenderVisual } from "@airdust/shared/senderVisual";

/** People of a workspace a message can name together, such as `@design-team` in Slack. */
export interface MentionGroup {
  readonly id: string;
  readonly handle: string;
  /** The workspace it is of, or the organisation. */
  readonly teamId: string;
}

/** By account. Lives in memory only, and is read again after a start. */
const groupsByAccount = new Map<string, ReadonlyArray<MentionGroup>>();

export function rememberMentionGroups(
  accountId: string,
  groups: ReadonlyArray<MentionGroup>,
): void {
  groupsByAccount.set(accountId, groups);
}

/** Lists the groups a message in a channel of this workspace can name, by what Slack calls them. */
export function listGroupsToMention(
  accountId: string,
  workspaceTeamId: string | undefined,
): ReadonlyArray<ChatPersonToMention> {
  const isThere = ({ teamId }: MentionGroup) =>
    workspaceTeamId === undefined || teamId === workspaceTeamId || teamId.startsWith("E");
  return (groupsByAccount.get(accountId) ?? [])
    .filter(isThere)
    .map(({ id, handle }) => ({
      id: id.toLowerCase(),
      name: handle,
      ...buildSenderVisual(handle),
    }))
    .toSorted((a, b) => a.name.localeCompare(b.name));
}
