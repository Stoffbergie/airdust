import type { ActivityItem, ActivityKind } from "@teamdust/contracts";

export type ActivityFilter = "all" | "unread" | "needsReply" | "mention" | "reply" | "reaction";

export interface GroupedActivityRow {
  readonly id: string;
  readonly itemIds: ReadonlyArray<string>;
  readonly tenantId: string;
  readonly kind: ActivityKind;
  readonly conversationId: string;
  readonly conversationTitle: string;
  readonly messageId: string;
  readonly rootMessageId: string | null;
  readonly primaryActor: string;
  readonly actorLabel: string;
  readonly preview: string;
  readonly createdAt: string;
  readonly isUnread: boolean;
}

function formatActorLabel(names: ReadonlyArray<string>): string {
  const first = names[0] ?? "Someone";
  if (names.length <= 1) return first;
  const second = names[1] ?? "someone";
  if (names.length === 2) return `${first} and ${second}`;
  return `${first}, ${second} +${names.length - 2}`;
}

function toRow(item: ActivityItem): GroupedActivityRow {
  return {
    id: item.id,
    itemIds: [item.id],
    tenantId: item.tenantId,
    kind: item.kind,
    conversationId: item.conversationId,
    conversationTitle: item.conversationTitle,
    messageId: item.messageId,
    rootMessageId: item.rootMessageId ?? null,
    primaryActor: item.actorName,
    actorLabel: item.actorName,
    preview: item.preview,
    createdAt: item.createdAt,
    isUnread: item.isUnread,
  };
}

/**
 * Rolls up burst reaction items targeting the same message while keeping mentions and replies
 * individual.
 */
export function groupActivityItems(
  items: ReadonlyArray<ActivityItem>,
): ReadonlyArray<GroupedActivityRow> {
  const rows: Array<GroupedActivityRow> = [];
  const reactionIndexByTarget = new Map<string, number>();
  const reactionActorsByTarget = new Map<string, Array<string>>();

  for (const item of items) {
    if (item.kind !== "reaction") {
      rows.push(toRow(item));
      continue;
    }

    const key = `${item.tenantId}\0${item.conversationId}\0${item.messageId}`;
    const existingIndex = reactionIndexByTarget.get(key);
    if (existingIndex === undefined) {
      reactionIndexByTarget.set(key, rows.length);
      reactionActorsByTarget.set(key, [item.actorName]);
      rows.push(toRow(item));
      continue;
    }

    const existing = rows[existingIndex];
    const actors = reactionActorsByTarget.get(key);
    if (existing === undefined || actors === undefined) continue;
    if (!actors.includes(item.actorName)) {
      actors.push(item.actorName);
    }
    rows[existingIndex] = {
      ...existing,
      itemIds: [...existing.itemIds, item.id],
      actorLabel: formatActorLabel(actors),
      isUnread: existing.isUnread || item.isUnread,
    };
  }

  return rows;
}

/** Filters grouped activity rows by the active inbox triage tab. */
export function filterActivityGroups(
  groups: ReadonlyArray<GroupedActivityRow>,
  filter: ActivityFilter,
): ReadonlyArray<GroupedActivityRow> {
  switch (filter) {
    case "all":
      return groups;
    case "unread":
      return groups.filter((row) => row.isUnread);
    case "needsReply":
      return groups.filter(
        (row) => row.isUnread && (row.kind === "mention" || row.kind === "reply"),
      );
    case "mention":
    case "reply":
    case "reaction":
      return groups.filter((row) => row.kind === filter);
  }
}
