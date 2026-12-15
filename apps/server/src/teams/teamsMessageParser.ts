// @effect-diagnostics globalDate:off -- Pure parser for Microsoft Teams REST and Trouter event payloads.
import type {
  ActivityItem,
  ActivityKind,
  Message,
  MessageAttachment,
  MessageMention,
  MessageReaction,
} from "@teamdust/contracts";
import { canonicalMri } from "@teamdust/shared/avatarMri";
import {
  extractQuoteAndBody,
  htmlToPlainText,
  normalizePreviewText,
  parseConsumptionHorizonMs,
  parseConsumptionHorizonReadAtMs,
} from "@teamdust/shared/messageFormat";
import { parseMessageCards } from "@teamdust/shared/richMessage";

import type { ReadReceiptInput } from "../store/CacheDb.ts";

export function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

export function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function asArray(value: unknown): ReadonlyArray<unknown> {
  return Array.isArray(value) ? value : [];
}

function parseJsonObjectOrArray(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return raw;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return raw;
  }
}

export function extractConversationIdFromLink(link: string): string | null {
  if (link.length === 0) return null;
  const marker = "/conversations/";
  const idx = link.indexOf(marker);
  if (idx >= 0) {
    const rest = link.slice(idx + marker.length);
    const segment = rest.split("/")[0] ?? "";
    const decoded = safeDecodeUriComponent(segment);
    const base = decoded.split(";messageid=")[0]?.trim() ?? "";
    return base.length > 0 ? base : null;
  }
  const threadMarker = "/threads/";
  const threadIdx = link.indexOf(threadMarker);
  if (threadIdx >= 0) {
    const rest = link.slice(threadIdx + threadMarker.length);
    const segment = rest.split("/")[0] ?? "";
    const decoded = safeDecodeUriComponent(segment).trim();
    return decoded.length > 0 ? decoded : null;
  }
  const base = link.split(";messageid=")[0]?.trim() ?? "";
  return base.length > 0 ? base : null;
}

function safeDecodeUriComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function parseReactions(
  rawEmotions: unknown,
  selfMri: string,
): ReadonlyArray<MessageReaction> {
  const reactions: Array<MessageReaction> = [];
  for (const item of asArray(rawEmotions)) {
    const entry = asRecord(item);
    const key = asString(entry.key).trim();
    if (key.length === 0) continue;
    const users = asArray(entry.users)
      .map((u) => canonicalMri(asString(asRecord(u).mri)))
      .filter((mri) => mri.length > 0);
    if (users.length === 0) continue;
    reactions.push({
      key,
      count: users.length,
      userMris: users,
      selfReacted: users.includes(selfMri),
    });
  }
  return reactions;
}

export function parseAttachments(rawFiles: unknown): ReadonlyArray<MessageAttachment> {
  const parsed = parseJsonObjectOrArray(rawFiles);
  const files = asArray(parsed);
  return files
    .map((item, index): MessageAttachment | null => {
      const file = asRecord(item);
      const fileInfo = asRecord(file.fileInfo);
      const url = asString(
        file.objectUrl || file.fileUrl || file.shareUrl || fileInfo.fileUrl || file.url,
      ).trim();
      const name = asString(file.fileName || file.title || file.name).trim();
      if (url.length === 0 && name.length === 0) return null;
      const extFromName = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
      const ext = (asString(file.fileType) || extFromName).toLowerCase();
      const isImage = ["png", "jpg", "jpeg", "gif", "webp", "avif"].includes(ext);
      return {
        id: asString(file.id || file.itemid) || `att-${index}`,
        name: name || "Attachment",
        contentType: isImage ? `image/${ext === "jpg" ? "jpeg" : ext}` : "application/octet-stream",
        url,
        isImage,
        sizeBytes: typeof file.size === "number" ? file.size : null,
      };
    })
    .filter((att): att is MessageAttachment => att !== null);
}

export function parseMentions(rawMentions: unknown): ReadonlyArray<MessageMention> {
  const parsed = parseJsonObjectOrArray(rawMentions);
  const list = asArray(parsed);
  return list
    .map((item): MessageMention | null => {
      const entry = asRecord(item);
      const mri = canonicalMri(asString(entry.mri));
      const displayName = asString(entry.displayName).trim();
      if (mri.length === 0 || displayName.length === 0) return null;
      return { mri, displayName };
    })
    .filter((mention): mention is MessageMention => mention !== null);
}

/** Parses a raw Teams Chat Service or Trouter message resource into a normalized Message. */
export function parseTeamsMessage(options: {
  readonly raw: Record<string, unknown>;
  readonly conversationId: string;
  readonly tenantId: string;
  readonly selfMri: string;
}): Message | null {
  const { raw, conversationId, tenantId, selfMri } = options;
  const id = asString(raw.id || raw.sequenceId || raw.clientmessageid).trim();
  const clientMessageId = asString(raw.clientmessageid).trim() || null;
  const messageType = asString(raw.messagetype);
  if (id.length === 0) return null;
  if (messageType.startsWith("Control/") || messageType.startsWith("ThreadActivity/")) {
    return null;
  }
  const props = asRecord(raw.properties);
  const rawHtml = asString(raw.content);
  const { quote, bodyText } = extractQuoteAndBody(rawHtml);
  const fromMri = canonicalMri(asString(raw.from));
  const deleted =
    (props.deletetime !== undefined && props.deletetime !== null) ||
    props.isdeleted === true ||
    props.isdeleted === "true";
  const rootMessageId = asString(raw.rootMessageId || props.rootMessageId).trim() || null;
  const subject = asString(props.subject).trim() || null;
  const pinned = props.pinned === true || asString(props.pinned) === "true";
  const cards = deleted ? [] : parseMessageCards(props.cards, raw.attachments);
  const isSelf = fromMri === selfMri;
  const createdAt =
    asString(raw.originalarrivaltime || raw.composetime).trim() || new Date().toISOString();

  return {
    id,
    conversationId,
    tenantId,
    rootMessageId: rootMessageId === id ? null : rootMessageId,
    subject: deleted ? null : subject,
    fromMri,
    fromDisplayName: asString(raw.imdisplayname).trim() || fromMri,
    contentHtml: deleted ? "" : rawHtml,
    plainText: deleted ? "" : bodyText,
    messageType: messageType || "RichText/Html",
    createdAt,
    editedAt: asString(props.edittime).trim() || null,
    deleted,
    isSelf,
    pinned: deleted ? false : pinned,
    bookmarked: false,
    reactions: parseReactions(props.emotions, selfMri),
    attachments: parseAttachments(props.files),
    cards,
    quote,
    mentions: parseMentions(props.mentions),
    replyCount: 0,
    readByCount: isSelf ? 1 : 0,
    clientMessageId,
  };
}

/** Parses per-participant `consumptionhorizons` payloads into read receipts for non-self members. */
export function parseConsumptionHorizons(
  rawHorizons: unknown,
  selfMri: string,
): ReadonlyArray<ReadReceiptInput> {
  const parsed = parseJsonObjectOrArray(rawHorizons);
  let entries: ReadonlyArray<unknown> = [];
  if (Array.isArray(parsed)) {
    entries = parsed;
  } else {
    const obj = asRecord(parsed);
    entries = asArray(obj.consumptionhorizons ?? obj.horizons);
  }

  const receipts: Array<ReadReceiptInput> = [];
  for (const rawEntry of entries) {
    const entry = asRecord(rawEntry);
    const userMri = canonicalMri(asString(entry.id || entry.mri));
    if (userMri.length === 0 || userMri === selfMri) continue;
    const horizon = asString(entry.consumptionhorizon || entry.consumptionHorizon);
    const readUpToMs = parseConsumptionHorizonMs(horizon);
    if (readUpToMs > 0) {
      receipts.push({
        userMri,
        readUpToMs,
        readAtMs: parseConsumptionHorizonReadAtMs(horizon),
      });
    }
  }
  return receipts;
}

function classifyActivityKind(rawType: string, rawSubtype: string): ActivityKind {
  const combined = `${rawType} ${rawSubtype}`.toLowerCase();
  if (combined.includes("mention")) return "mention";
  if (
    combined.includes("react") ||
    combined.includes("like") ||
    combined.includes("heart") ||
    combined.includes("emotion")
  ) {
    return "reaction";
  }
  if (combined.includes("reply") || combined.includes("quote")) return "reply";
  return "unread";
}

export function buildActivityItemId(
  kind: ActivityKind,
  conversationId: string,
  messageId: string,
  actorKey?: string,
): string {
  const suffix = actorKey && actorKey.trim().length > 0 ? `:${actorKey.trim()}` : "";
  return `${kind}:${conversationId}:${messageId}${suffix}`;
}

/** Parses a Teams `48:notifications` activity feed message into a normalized ActivityItem. */
export function parseActivityNotification(options: {
  readonly raw: Record<string, unknown>;
  readonly tenantId: string;
  readonly notificationsHorizonMs: number;
  readonly conversationTitleLookup?: ((conversationId: string) => string | null) | undefined;
}): ActivityItem | null {
  const { raw, tenantId, notificationsHorizonMs, conversationTitleLookup } = options;
  const id = asString(raw.id).trim();
  if (id.length === 0) return null;
  const props = asRecord(raw.properties);
  const activity = asRecord(parseJsonObjectOrArray(props.activity));
  if (Object.keys(activity).length === 0) return null;

  const sourceThreadId =
    asString(
      activity.sourceThreadId ||
        activity.sourceConversationId ||
        activity.conversationId ||
        activity.targetThreadId,
    ).trim() ||
    extractConversationIdFromLink(
      asString(activity.sourceMessageLink || activity.sourceThreadLink),
    ) ||
    "";
  if (sourceThreadId.length === 0) return null;

  const replyChainId = asString(activity.sourceReplyChainId).trim();
  const messageId =
    asString(
      activity.sourceMessageId || replyChainId || activity.messageId || activity.activityId,
    ).trim() || id;
  const rootMessageId = replyChainId.length > 0 && replyChainId !== messageId ? replyChainId : null;

  const activityType = asString(activity.activityType);
  const activitySubtype = asString(activity.activitySubtype);
  const kind = classifyActivityKind(activityType, activitySubtype);
  const rawSourceUserId = asString(activity.sourceUserId).trim();
  const reactionActorKey =
    kind === "reaction" && rawSourceUserId.length > 0 ? canonicalMri(rawSourceUserId) : undefined;

  const actorName =
    asString(
      activity.sourceUserImDisplayName ||
        activity.actorDisplayName ||
        raw.imdisplayname ||
        activity.sourceUserId,
    ).trim() || "Someone";

  const rawPreview =
    asString(activity.messagePreview) ||
    asString(activity.activityPreview) ||
    htmlToPlainText(asString(raw.content));
  const preview = normalizePreviewText(rawPreview || `${actorName} interacted with your message`);

  const conversationTitle =
    asString(
      activity.sourceThreadTopic || activity.conversationTitle || activity.teamName,
    ).trim() ||
    conversationTitleLookup?.(sourceThreadId) ||
    "Conversation";

  const createdAt =
    asString(activity.activityTimestamp || raw.originalarrivaltime || raw.composetime).trim() ||
    new Date().toISOString();
  const createdMs = Date.parse(createdAt);
  const explicitlyRead =
    props.isread === true ||
    props.isread === "true" ||
    activity.isRead === true ||
    activity.isRead === "true";
  const isUnread =
    !explicitlyRead &&
    (notificationsHorizonMs <= 0 ||
      !Number.isFinite(createdMs) ||
      createdMs > notificationsHorizonMs);

  return {
    id: buildActivityItemId(kind, sourceThreadId, messageId, reactionActorKey),
    tenantId,
    kind,
    conversationId: sourceThreadId,
    conversationTitle,
    messageId,
    rootMessageId,
    actorName,
    preview,
    createdAt,
    isUnread,
  };
}

export type TrouterDomainEvent =
  | {
      readonly _tag: "NewMessage";
      readonly conversationId: string;
      readonly message: Message;
    }
  | {
      readonly _tag: "MessageUpdated";
      readonly conversationId: string;
      readonly message: Message;
    }
  | {
      readonly _tag: "Typing";
      readonly conversationId: string;
      readonly userMri: string;
      readonly displayName: string;
      readonly isTyping: boolean;
    }
  | {
      readonly _tag: "ReadReceipt";
      readonly conversationId: string;
      readonly receipts: ReadonlyArray<ReadReceiptInput>;
      readonly selfHorizon: string | null;
    }
  | {
      readonly _tag: "ActivityNotification";
      readonly item: ActivityItem;
    }
  | {
      readonly _tag: "ConversationChanged";
      readonly conversationId: string;
    };

function parseSingleTeamsEvent(options: {
  readonly event: Record<string, unknown>;
  readonly tenantId: string;
  readonly selfMri: string;
  readonly conversationTitleLookup?: ((conversationId: string) => string | null) | undefined;
}): ReadonlyArray<TrouterDomainEvent> {
  const { event, tenantId, selfMri, conversationTitleLookup } = options;
  const resourceType = asString(event.resourceType || event.type);
  const resource = asRecord(event.resource);
  const resourceLink = asString(event.resourceLink);
  const conversationId =
    extractConversationIdFromLink(asString(resource.conversationLink)) ||
    extractConversationIdFromLink(resourceLink) ||
    extractConversationIdFromLink(asString(resource.id)) ||
    extractConversationIdFromLink(asString(resource.to)) ||
    "";

  if (conversationId.length === 0) return [];

  const lowerConv = conversationId.toLowerCase();
  if (lowerConv.startsWith("48:notifications")) {
    if (resourceType === "ConversationUpdate" || resourceType === "ThreadUpdate") {
      const props = asRecord(resource.properties);
      const selfHorizon = asString(props.consumptionhorizon || resource.consumptionhorizon).trim();
      if (selfHorizon.length > 0) {
        return [
          {
            _tag: "ReadReceipt",
            conversationId,
            receipts: [],
            selfHorizon,
          },
        ];
      }
      return [];
    }
    const item = parseActivityNotification({
      raw: resource,
      tenantId,
      notificationsHorizonMs: 0,
      conversationTitleLookup,
    });
    return item !== null ? [{ _tag: "ActivityNotification", item }] : [];
  }

  const messageType = asString(resource.messagetype);
  if (messageType === "Control/Typing" || messageType === "Control/ClearTyping") {
    const userMri = canonicalMri(asString(resource.from));
    if (userMri.length === 0 || userMri === selfMri) return [];
    return [
      {
        _tag: "Typing",
        conversationId,
        userMri,
        displayName: asString(resource.imdisplayname).trim(),
        isTyping: messageType === "Control/Typing",
      },
    ];
  }

  if (resourceType === "NewMessage" || resourceType === "MessageUpdate") {
    const message = parseTeamsMessage({
      raw: resource,
      conversationId,
      tenantId,
      selfMri,
    });
    if (message === null) return [];
    return [
      {
        _tag: resourceType === "NewMessage" ? "NewMessage" : "MessageUpdated",
        conversationId,
        message,
      },
    ];
  }

  if (resourceType === "ConversationUpdate" || resourceType === "ThreadUpdate") {
    const props = asRecord(resource.properties);
    const threadProps = asRecord(resource.threadProperties);
    const receipts = [
      ...parseConsumptionHorizons(props.consumptionhorizons, selfMri),
      ...parseConsumptionHorizons(threadProps.consumptionhorizons, selfMri),
    ];
    const selfHorizon =
      asString(props.consumptionhorizon || resource.consumptionhorizon).trim() || null;

    const events: Array<TrouterDomainEvent> = [];
    if (receipts.length > 0 || selfHorizon !== null) {
      events.push({
        _tag: "ReadReceipt",
        conversationId,
        receipts,
        selfHorizon,
      });
    } else {
      events.push({ _tag: "ConversationChanged", conversationId });
    }
    return events;
  }

  return [];
}

/** Parses a Teams event batch or Trouter message body into normalized real-time domain events. */
export function parseTeamsEventPayload(options: {
  readonly payload: unknown;
  readonly tenantId: string;
  readonly selfMri: string;
  readonly conversationTitleLookup?: ((conversationId: string) => string | null) | undefined;
}): ReadonlyArray<TrouterDomainEvent> {
  const { payload, tenantId, selfMri, conversationTitleLookup } = options;
  const decoded = parseJsonObjectOrArray(payload);
  const events: Array<TrouterDomainEvent> = [];

  if (Array.isArray(decoded)) {
    for (const entry of decoded) {
      events.push(
        ...parseSingleTeamsEvent({
          event: asRecord(entry),
          tenantId,
          selfMri,
          conversationTitleLookup,
        }),
      );
    }
    return events;
  }

  const obj = asRecord(decoded);
  if (Array.isArray(obj.eventMessages)) {
    for (const entry of obj.eventMessages) {
      events.push(
        ...parseSingleTeamsEvent({
          event: asRecord(entry),
          tenantId,
          selfMri,
          conversationTitleLookup,
        }),
      );
    }
    return events;
  }

  if (obj.resource !== undefined || obj.resourceType !== undefined) {
    events.push(
      ...parseSingleTeamsEvent({
        event: obj,
        tenantId,
        selfMri,
        conversationTitleLookup,
      }),
    );
  }

  return events;
}

export type SocketIoFrame =
  | { readonly kind: "disconnect" }
  | { readonly kind: "connect" }
  | { readonly kind: "heartbeat" }
  | {
      readonly kind: "message";
      readonly ackId: string | null;
      readonly payload: Record<string, unknown>;
    }
  | {
      readonly kind: "event";
      readonly name: string;
      readonly args: ReadonlyArray<unknown>;
    }
  | { readonly kind: "unknown"; readonly raw: string };

/** Parses a Socket.IO v1 / Trouter WebSocket text frame. */
export function parseSocketIoFrame(raw: string): SocketIoFrame {
  if (raw === "0::" || raw.startsWith("0:")) return { kind: "disconnect" };
  if (raw === "1::" || raw.startsWith("1:")) return { kind: "connect" };
  if (raw === "2::" || raw.startsWith("2:")) return { kind: "heartbeat" };

  if (raw.startsWith("3:")) {
    const firstColon = raw.indexOf(":");
    const secondColon = raw.indexOf(":", firstColon + 1);
    const thirdColon = raw.indexOf(":", secondColon + 1);
    if (thirdColon < 0) return { kind: "unknown", raw };
    const idSegment = raw
      .slice(firstColon + 1, secondColon)
      .replace(/\+$/, "")
      .trim();
    const data = raw.slice(thirdColon + 1);
    const parsed = asRecord(parseJsonObjectOrArray(data));
    return {
      kind: "message",
      ackId: idSegment.length > 0 ? idSegment : null,
      payload: parsed,
    };
  }

  if (raw.startsWith("5:")) {
    const firstColon = raw.indexOf(":");
    const secondColon = raw.indexOf(":", firstColon + 1);
    const thirdColon = raw.indexOf(":", secondColon + 1);
    if (thirdColon < 0) return { kind: "unknown", raw };
    const data = raw.slice(thirdColon + 1);
    const parsed = asRecord(parseJsonObjectOrArray(data));
    const name = asString(parsed.name);
    if (name.length === 0) return { kind: "unknown", raw };
    return {
      kind: "event",
      name,
      args: asArray(parsed.args),
    };
  }

  return { kind: "unknown", raw };
}

/** Parses a Socket.IO v1 HTTP handshake response (`sid:heartbeat:close:transports`). */
export function parseSocketIoHandshake(body: string): {
  readonly sessionId: string;
  readonly heartbeatTimeoutSeconds: number;
  readonly closeTimeoutSeconds: number;
} | null {
  const parts = body.trim().split(":");
  const sessionId = parts[0]?.trim() ?? "";
  if (sessionId.length === 0) return null;
  const heartbeat = Number(parts[1] ?? "60");
  const close = Number(parts[2] ?? "60");
  return {
    sessionId,
    heartbeatTimeoutSeconds: Number.isFinite(heartbeat) && heartbeat > 0 ? heartbeat : 60,
    closeTimeoutSeconds: Number.isFinite(close) && close > 0 ? close : 60,
  };
}
