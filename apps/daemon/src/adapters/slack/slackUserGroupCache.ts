/** People of a workspace who are mentioned together, such as `@design-team`. */
export interface SlackUserGroup {
  readonly handle: string;
  /** The signed-in person is in it. */
  readonly isOwn: boolean;
}

/** What a group is called while its name is not known. */
export const UNNAMED_GROUP = "group";

/** What is known of the groups in a workspace, for each account, as only some people are in one. */
export const slackUserGroupCache = {
  groups: new Map<string, SlackUserGroup>(),
  pendingRequests: new Map<string, Promise<void>>(),
  /** Until when a list or a group is not asked for again. After that, people may have joined. */
  freshUntilMs: new Map<string, number>(),
  pausedUntilMs: new Map<string, number>(),
};

/** Reads a remembered group. */
export function readSlackUserGroup(accountId: string, groupId: string): SlackUserGroup | undefined {
  return slackUserGroupCache.groups.get(`${accountId}:${groupId}`);
}
