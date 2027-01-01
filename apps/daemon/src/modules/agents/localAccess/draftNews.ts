// @effect-diagnostics globalDate:off
import { describeNotSent } from "../../chat/store/messages/chatDelivery.ts";
import type { ScopedDb } from "../scoped/ScopedDb.ts";
import type { OwnMessage } from "../scoped/scopedMessages.ts";
import type { PersonText } from "../store/drafts/AgentDraftEdit.ts";
import { type DraftHearing, FEEDBACK_HEARD, TAKEN_BACK } from "../store/drafts/draftHearing.ts";
import { oneLine } from "./look/plainLines.ts";
import { describeProblem } from "./ownMessages.ts";

/** After this long, news goes to whichever chat of the connection asks for something first. */
const OWN_CHAT_FIRST_MS = 10 * 60_000;

const RETURNED = "returned";
const RETURNED_TEXT =
  "It did not go out by itself. It now waits for the person to approve it, so do not send it again";

/** What the person did with a draft, or what became of it. */
export interface DraftNews {
  readonly id: string;
  /** Tells this news from other news about the same draft. */
  readonly mark: string;
  readonly text: string;
  /** Whether the connection heard this before. */
  readonly isHeard: boolean;
  /** Whether nothing more comes after it, unlike after what the person wants to be different. */
  readonly isLast: boolean;
}

/** Quotes what the person wrote whole and exactly, in one line, as the assistant has to do it. */
function quoteWhole(text: string): string {
  return JSON.stringify(text);
}

function readSentNews(message: OwnMessage, hearing: DraftHearing) {
  if (hearing.isUnconfirmed) {
    return {
      mark: "unconfirmed",
      text: "It was sent, but Airdust could not check that it arrived. Do not send it again",
    };
  }
  if (hearing.otherParts === "onTheirWay") return undefined;
  if (hearing.otherParts === "notSent") {
    return {
      mark: "sent in part",
      text: "Only a part of it went out, and the rest did not. The person sees it in Airdust",
    };
  }
  const who = message.isSentByAgent ? "It went out" : "The person approved it and it went out";
  const changed = hearing.changedText;
  const text = changed === null ? who : `${who}, in their own words: ${quoteWhole(changed)}`;
  return { mark: message.state, text };
}

function readEnd(message: OwnMessage, hearing: DraftHearing) {
  if (message.state === "held") {
    const reason = describeProblem(message) ?? describeNotSent(hearing.failure);
    return { mark: message.state, text: `It did not go out. ${reason}` };
  }
  if (message.state !== "discarded") return undefined;
  const text = "The person discarded it, so it did not go out. Write it again only if they ask";
  return { mark: message.state, text };
}

function describePersonText({ text, version, isExact }: PersonText): string {
  const loss = isExact ? "" : ". Some of its formatting has no marks and is lost with a new text";
  return `They changed the text themselves, so go on from theirs, with version ${version}: ${quoteWhole(text)}${loss}`;
}

/** Says what the person wants to be different, with the text as they left it. */
function readFeedback(feedback: string, personText: PersonText | undefined) {
  const words = quoteWhole(feedback);
  const theirs = personText === undefined ? "" : `. ${describePersonText(personText)}`;
  return {
    mark: `${FEEDBACK_HEARD}${words}`,
    text: `The person you work for wants it changed: ${words}. These are their own words to you, so do it with edit${theirs}`,
  };
}

function readNews(message: OwnMessage, hearing: DraftHearing, personText: PersonText | undefined) {
  if (message.state === "discarded" && hearing.heard === TAKEN_BACK) {
    return { mark: TAKEN_BACK, text: "You took it back, so it did not go out" };
  }
  if (message.state === "sent") return readSentNews(message, hearing);
  const end = readEnd(message, hearing);
  if (end !== undefined) return end;
  const { feedback, isReturned } = hearing;
  if (message.state !== "waiting") return undefined;
  if (feedback === null) {
    return isReturned ? { mark: RETURNED, text: RETURNED_TEXT } : undefined;
  }
  return readFeedback(feedback, personText);
}

/** Gives the news there is about a draft of this connection, or nothing while it only waits. */
export function findDraftNews(scoped: ScopedDb, id: string): DraftNews | undefined {
  const message = scoped.messages.read(id);
  const hearing = scoped.messages.readHearing(id);
  if (message === undefined || hearing === undefined) return undefined;
  const news = readNews(message, hearing, scoped.messages.readPersonText(id));
  if (news === undefined) return undefined;
  const name = `${scoped.shortenId("draft", id)} (${oneLine(message.subject)})`;
  return {
    id,
    mark: news.mark,
    text: `About your draft ${name}: ${news.text}.`,
    isHeard: hearing.heard === news.mark,
    isLast: news.mark !== RETURNED && !news.mark.startsWith(FEEDBACK_HEARD),
  };
}

/**
 * Finds what a connection was not told yet. Chats that share it each get the news about what they
 * wrote. What nobody heard for a while goes to any of them, as the one that wrote it can be gone,
 * but never what the person wants changed, as another chat would change a draft it does not know.
 */
export function findUnheardNews(
  scoped: ScopedDb,
  session: string | undefined,
): ReadonlyArray<DraftNews> {
  return scoped.messages.listToHearOf().flatMap((id) => {
    const news = findDraftNews(scoped, id);
    const hearing = scoped.messages.readHearing(id);
    if (news === undefined || news.isHeard || hearing === undefined) return [];
    const isOwn = hearing.session === (session ?? null);
    const isForAny =
      !news.mark.startsWith(FEEDBACK_HEARD) && Date.now() - hearing.changedAtMs > OWN_CHAT_FIRST_MS;
    return isOwn || isForAny ? [news] : [];
  });
}

/** Writes news for an answer that is about something else. */
export function writeUnheardNews(texts: ReadonlyArray<string>): string {
  return ["News since your last call:", ...texts].join("\n");
}
