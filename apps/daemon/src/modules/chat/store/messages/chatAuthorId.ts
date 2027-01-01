import type { ChatMessageView } from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/accounts/chatSources";

import { toPersonKey } from "../../../people/store/personPictures.ts";

/** Set on a message an app wrote. */
export const FROM_APP_FLAG = 1024;
/** Also set when that app is a workflow. */
export const FROM_WORKFLOW_FLAG = 2048;

const PERSON_KEY = {
  teams: /^8:/,
  slack: /^[uw][a-z0-9]+$/,
  whatsapp: /@(?:s\.whatsapp\.net|lid)$/,
};
const SLACK_BOT_KEY = /^b[a-z0-9]+(?:-[a-z0-9]+)?$/;

/** Whether an id is that of a Slack app, and not of an account a person or a bot has. */
export function isSlackAppId(subjectId: string): boolean {
  return SLACK_BOT_KEY.test(toPersonKey(subjectId));
}

/** Reports whether a Teams or Slack sender/peer id belongs to a bot rather than a person. */
export function isBotPersonKey(subjectId: string): boolean {
  const key = toPersonKey(subjectId);
  return key.startsWith("28:") || key === "uslackbot" || isSlackAppId(key);
}

/**
 * Tells who wrote a message, in the form mentions use. Nothing for an app, or when the provider did
 * not say who it was: those share an id without being the same sender.
 */
export function readAuthorId(message: {
  readonly account_id: string;
  readonly sender_subject_id: string;
  readonly is_self: number;
  readonly flags_mask: number;
}): string | undefined {
  const account = message.account_id.toLowerCase().split(":");
  const [source] = account;
  if (!isChatSource(source)) return undefined;
  if ((message.flags_mask & FROM_APP_FLAG) !== 0) return undefined;
  const ownId = account.at(-1) ?? "";
  if (message.is_self === 1) return source === "teams" ? `8:orgid:${ownId}` : ownId;
  const key = toPersonKey(message.sender_subject_id);
  return PERSON_KEY[source].test(key) ? key : undefined;
}

/** Tells which app wrote a message. Nothing for a person, and for what the user sent through one. */
export function readAuthorApp(message: {
  readonly sender_subject_id: string;
  readonly is_self: number;
  readonly flags_mask: number;
}): ChatMessageView["app"] {
  if ((message.flags_mask & FROM_APP_FLAG) === 0 || message.is_self === 1) return undefined;
  const isWorkflow = (message.flags_mask & FROM_WORKFLOW_FLAG) !== 0;
  return {
    id: toPersonKey(message.sender_subject_id),
    label: isWorkflow ? "Workflow" : "App",
  };
}
