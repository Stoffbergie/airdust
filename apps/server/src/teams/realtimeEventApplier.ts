// @effect-diagnostics globalDate:off -- Translates normalized Trouter/poll domain events into CacheDb updates and TeamsChange notifications.
import type { ActivityItem, Message, TeamsChange } from "@teamdust/contracts";
import { normalizePreviewText, parseConsumptionHorizonMs } from "@teamdust/shared/messageFormat";

import type { CacheDbHandle } from "../store/CacheDb.ts";
import { buildActivityItemId, type TrouterDomainEvent } from "./teamsMessageParser.ts";

const TYPING_TTL_MS = 6_000;

export interface ApplyRealtimeResult {
  readonly changes: ReadonlyArray<TeamsChange>;
  readonly needsConversationRefresh: boolean;
}

function resolveDisplayName(options: {
  readonly db: CacheDbHandle;
  readonly tenantId: string;
  readonly conversationId: string;
  readonly userMri: string;
  readonly fallbackName: string;
}): string {
  const { db, tenantId, conversationId, userMri, fallbackName } = options;
  if (fallbackName.trim().length > 0 && fallbackName !== userMri) {
    return fallbackName.trim();
  }
  const conversation = db.getConversation(tenantId, conversationId);
  const member = conversation?.members.find((m) => m.mri === userMri);
  if (member && member.displayName.trim().length > 0) {
    return member.displayName.trim();
  }
  return fallbackName.trim() || "Someone";
}

function deriveReactionActivityItems(options: {
  readonly tenantId: string;
  readonly selfMri: string;
  readonly conversationTitle: string;
  readonly previous: Message | null;
  readonly next: Message;
  readonly nowIso: string;
}): ReadonlyArray<ActivityItem> {
  const { tenantId, selfMri, conversationTitle, previous, next, nowIso } = options;
  if (!next.isSelf || next.deleted) return [];

  const previousByKey = new Map<string, ReadonlySet<string>>();
  for (const reaction of previous?.reactions ?? []) {
    previousByKey.set(reaction.key, new Set(reaction.userMris));
  }

  const items: Array<ActivityItem> = [];
  for (const reaction of next.reactions) {
    const prevUsers = previousByKey.get(reaction.key);
    for (const userMri of reaction.userMris) {
      if (userMri === selfMri) continue;
      if (prevUsers?.has(userMri)) continue;
      items.push({
        id: buildActivityItemId("reaction", next.conversationId, next.id, userMri),
        tenantId,
        kind: "reaction",
        conversationId: next.conversationId,
        conversationTitle,
        messageId: next.id,
        rootMessageId: next.rootMessageId,
        actorName: userMri,
        preview: normalizePreviewText(`Reacted ${reaction.key} to: ${next.plainText}`),
        createdAt: nowIso,
        isUnread: true,
      });
    }
  }
  return items;
}

/**
 * Applies one real-time Teams event to CacheDb and returns the TeamsChange notifications to
 * publish.
 */
export function applyRealtimeEvent(options: {
  readonly db: CacheDbHandle;
  readonly event: TrouterDomainEvent;
  readonly tenantId: string;
  readonly selfMri: string;
  readonly nowMs: number;
}): ApplyRealtimeResult {
  const { db, event, tenantId, selfMri, nowMs } = options;
  const changes: Array<TeamsChange> = [];

  switch (event._tag) {
    case "Typing": {
      const displayName = resolveDisplayName({
        db,
        tenantId,
        conversationId: event.conversationId,
        userMri: event.userMri,
        fallbackName: event.displayName,
      });
      changes.push({
        _tag: "TypingIndicator",
        tenantId,
        conversationId: event.conversationId,
        userMri: event.userMri,
        displayName,
        isTyping: event.isTyping,
        expiresAt: new Date(nowMs + TYPING_TTL_MS).toISOString(),
      });
      return { changes, needsConversationRefresh: false };
    }

    case "ActivityNotification": {
      db.upsertActivity([event.item]);
      changes.push({ _tag: "ActivityUpdated", tenantId });
      return { changes, needsConversationRefresh: false };
    }

    case "ConversationChanged": {
      changes.push({
        _tag: "ConversationsUpdated",
        tenantId,
        conversationIds: [event.conversationId],
      });
      return { changes, needsConversationRefresh: true };
    }

    case "ReadReceipt": {
      if (event.conversationId.toLowerCase().startsWith("48:notifications")) {
        const horizonMs = parseConsumptionHorizonMs(event.selfHorizon);
        if (horizonMs > 0) {
          const cleared = db.markActivityReadBefore(tenantId, horizonMs);
          if (cleared > 0) {
            changes.push({ _tag: "ActivityUpdated", tenantId });
          }
        }
        return { changes, needsConversationRefresh: false };
      }

      if (event.receipts.length > 0) {
        const receiptsChanged = db.upsertReadReceipts(
          tenantId,
          event.conversationId,
          event.receipts,
        );
        if (receiptsChanged) {
          changes.push({
            _tag: "MessagesUpdated",
            tenantId,
            conversationId: event.conversationId,
          });
        }
      }

      if (event.selfHorizon !== null) {
        const existing = db.getConversation(tenantId, event.conversationId);
        if (existing !== null) {
          const horizonMs = parseConsumptionHorizonMs(event.selfHorizon);
          const previousHorizonMs = parseConsumptionHorizonMs(existing.consumptionHorizon);
          const lastMsgMs = existing.lastMessageAt ? Date.parse(existing.lastMessageAt) : 0;
          const isUnread =
            lastMsgMs > 0 && horizonMs > 0 ? lastMsgMs > horizonMs : existing.isUnread;
          if (!isUnread && horizonMs > previousHorizonMs) {
            db.clearConversationSnoozeWoken(tenantId, event.conversationId);
          }
          db.upsertConversations([
            {
              ...existing,
              consumptionHorizon: event.selfHorizon,
              isUnread,
              unreadCount: isUnread ? Math.max(1, existing.unreadCount) : 0,
            },
          ]);
          changes.push({
            _tag: "ConversationsUpdated",
            tenantId,
            conversationIds: [event.conversationId],
          });
          if (!isUnread) {
            const cleared = db.markActivityReadForConversation(tenantId, event.conversationId);
            if (cleared > 0) {
              changes.push({ _tag: "ActivityUpdated", tenantId });
            }
          }
        }
      }

      return { changes, needsConversationRefresh: false };
    }

    case "MessageUpdated": {
      const previous = db.getMessage(tenantId, event.conversationId, event.message.id);
      const conversation = db.getConversation(tenantId, event.conversationId);
      const convTitle = conversation?.teamName
        ? `${conversation.teamName} / ${conversation.title}`
        : (conversation?.title ?? "Conversation");
      db.upsertMessages([event.message]);

      const reactionItems = deriveReactionActivityItems({
        tenantId,
        selfMri,
        conversationTitle: convTitle,
        previous,
        next: event.message,
        nowIso: new Date(nowMs).toISOString(),
      }).map((item) => ({
        ...item,
        actorName: resolveDisplayName({
          db,
          tenantId,
          conversationId: event.conversationId,
          userMri: item.actorName,
          fallbackName: "",
        }),
      }));
      if (reactionItems.length > 0) {
        db.upsertActivity(reactionItems);
      }

      const nowMentionsSelf =
        !event.message.isSelf &&
        !event.message.deleted &&
        event.message.mentions.some((m) => m.mri === selfMri);
      const previouslyMentionedSelf = previous?.mentions.some((m) => m.mri === selfMri) ?? false;
      const addedMention = nowMentionsSelf && !previouslyMentionedSelf;
      if (addedMention) {
        db.upsertActivity(
          [
            {
              id: buildActivityItemId("mention", event.conversationId, event.message.id),
              tenantId,
              kind: "mention",
              conversationId: event.conversationId,
              conversationTitle: convTitle,
              messageId: event.message.id,
              rootMessageId: event.message.rootMessageId,
              actorName: event.message.fromDisplayName,
              preview: normalizePreviewText(event.message.plainText || "Mentioned you"),
              createdAt: new Date(nowMs).toISOString(),
              isUnread: true,
            },
          ],
          { reopenUnread: true },
        );
      }

      if (reactionItems.length > 0 || addedMention) {
        changes.push({ _tag: "ActivityUpdated", tenantId });
      }

      changes.push({
        _tag: "MessagesUpdated",
        tenantId,
        conversationId: event.conversationId,
      });
      return { changes, needsConversationRefresh: false };
    }

    case "NewMessage": {
      const { message, conversationId } = event;
      const existingMessage = db.getMessage(tenantId, conversationId, message.id);
      db.upsertMessages([message]);

      if (message.rootMessageId !== null && existingMessage === null) {
        const root = db.getMessage(tenantId, conversationId, message.rootMessageId);
        if (root !== null) {
          db.upsertMessages([{ ...root, replyCount: root.replyCount + 1 }]);
        }
      }

      const conversation = db.getConversation(tenantId, conversationId);
      const needsConversationRefresh = conversation === null;
      if (conversation !== null) {
        const incomingMs = Date.parse(message.createdAt);
        const existingLastMs = conversation.lastMessageAt
          ? Date.parse(conversation.lastMessageAt)
          : 0;
        const isNewer =
          !Number.isFinite(existingLastMs) ||
          !Number.isFinite(incomingMs) ||
          incomingMs >= existingLastMs;

        if (isNewer && !message.deleted) {
          const markUnread = !message.isSelf && existingMessage === null;
          db.upsertConversations([
            {
              ...conversation,
              lastMessageText: normalizePreviewText(message.plainText || "New message"),
              lastMessageAt: message.createdAt,
              lastMessageFrom: message.fromDisplayName,
              isUnread: markUnread ? true : conversation.isUnread,
              unreadCount: markUnread ? conversation.unreadCount + 1 : conversation.unreadCount,
            },
          ]);
        }
      }

      const isMention =
        !message.isSelf && !message.deleted && message.mentions.some((m) => m.mri === selfMri);
      if (existingMessage === null && !message.isSelf && !message.deleted) {
        const convTitle = conversation?.teamName
          ? `${conversation.teamName} / ${conversation.title}`
          : (conversation?.title ?? "Conversation");
        const isReplyToParticipatedThread =
          message.rootMessageId !== null &&
          db.hasSelfRepliedInThread(tenantId, conversationId, message.rootMessageId);
        if (isMention || isReplyToParticipatedThread) {
          const kind = isMention ? "mention" : "reply";
          const activityItem: ActivityItem = {
            id: buildActivityItemId(kind, conversationId, message.id),
            tenantId,
            kind,
            conversationId,
            conversationTitle: convTitle,
            messageId: message.id,
            rootMessageId: message.rootMessageId,
            actorName: message.fromDisplayName,
            preview: normalizePreviewText(message.plainText || "New message"),
            createdAt: message.createdAt,
            isUnread: true,
          };
          db.upsertActivity([activityItem]);
          changes.push({ _tag: "ActivityUpdated", tenantId });
        }
      }

      changes.push({
        _tag: "MessagesUpdated",
        tenantId,
        conversationId,
        ...(existingMessage === null && !message.deleted
          ? {
              incoming: {
                messageId: message.id,
                rootMessageId: message.rootMessageId,
                fromDisplayName: message.fromDisplayName,
                preview: normalizePreviewText(message.plainText || "New message"),
                isSelf: message.isSelf,
                mentionsSelf: isMention,
              },
            }
          : {}),
      });
      changes.push({
        _tag: "ConversationsUpdated",
        tenantId,
        conversationIds: [conversationId],
      });

      return { changes, needsConversationRefresh };
    }
  }
}
