import type { ChatBodyBlock, ChatTextSpan } from "@airdust/contracts";

import { findMessageTimes, type MessageTime } from "../../calendar/times/messageTimes.ts";
import { readTimeInText } from "../../calendar/times/timeInText.ts";
import { namesZone } from "../../calendar/times/zoneClock.ts";

/** Words that belong together, and when something is if that is what they say. */
interface TimedPart {
  readonly spans: ReadonlyArray<ChatTextSpan>;
  readonly time?: MessageTime | undefined;
}

const isWords = (span: ChatTextSpan) =>
  span.href === undefined &&
  span.mention !== true &&
  span.channelId === undefined &&
  span.code !== true;
const isPlain = (span: ChatTextSpan) => isWords(span) && span.strike !== true;

function sliceSpans(
  spans: ReadonlyArray<ChatTextSpan>,
  from: number,
  to: number,
): ReadonlyArray<ChatTextSpan> {
  let offset = 0;
  return spans.flatMap((span) => {
    const text = span.text.slice(Math.max(0, from - offset), Math.max(0, to - offset));
    offset += span.text.length;
    return text === "" ? [] : [{ ...span, text }];
  });
}

const PART_OF_THIS_DAY = /\bthis (?:morning|afternoon|evening)\b/i;

/** Whether a text names a day or a clock, which a time in the answer to it is then on. */
export function namesDayOrClock(spans: ReadonlyArray<ChatTextSpan>): boolean {
  const text = spans
    .map((span) => (isPlain({ ...span, code: undefined }) ? span.text : " "))
    .join("");
  return (
    PART_OF_THIS_DAY.test(text) ||
    namesZone(text) ||
    readTimeInText(text, "2000-01-01").dateKey !== undefined
  );
}

/** The words of a message itself, without what it quotes or crosses out. */
export function readOwnWords(blocks: ReadonlyArray<ChatBodyBlock>): string {
  return blocks
    .filter(({ kind }) => kind !== "quote" && kind !== "pictures")
    .flatMap(({ spans }) => [
      ...spans.map(({ text, strike }) => (strike === true ? " " : text)),
      " ",
    ])
    .join("");
}

/** Takes the words apart that say on which day and at what time something is. */
export function splitAtTimes(
  spans: ReadonlyArray<ChatTextSpan>,
  sent: {
    readonly sentAt: number | undefined;
    readonly isWholeMessage: boolean;
    /** All the words of the message. A clock named there may be meant for them too. */
    readonly ownWords: string;
  },
): ReadonlyArray<TimedPart> {
  const { sentAt, isWholeMessage } = sent;
  if (sentAt === undefined) return [{ spans }];
  const text = spans.map((span) => span.text).join("");
  const saysOnlyWords = spans.every((span) => isWords(span) || span.mention === true);
  const plainText = spans
    .map((span) => (isPlain(span) ? span.text : " ".repeat(span.text.length)))
    .join("");
  const times = findMessageTimes(plainText, {
    sentAt,
    isWholeMessage: isWholeMessage && saysOnlyWords,
  })
    .filter(({ from, to }) => sliceSpans(spans, from, to).every(isWords))
    .map((time) => ({ ...time, before: text.slice(time.from - time.before.length, time.from) }));
  const isClockElsewhere = times.length > 0 && !namesZone(plainText) && namesZone(sent.ownWords);
  if (times.length === 0 || isClockElsewhere) return [{ spans }];
  const parts: Array<TimedPart> = [];
  let at = 0;
  for (const time of times) {
    parts.push({ spans: sliceSpans(spans, at, time.from) });
    parts.push({ spans: sliceSpans(spans, time.from, time.to), time });
    at = time.to;
  }
  parts.push({ spans: sliceSpans(spans, at, text.length) });
  return parts.filter((part) => part.spans.length > 0);
}
