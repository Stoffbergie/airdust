import * as Schema from "effect/Schema";

import { WrittenText } from "@airdust/contracts";
import { toPlainText, trimWritten } from "@airdust/shared/writing/writtenText";

const isWrittenText = Schema.is(WrittenText);
const LINK_RE = /^(?:https?|mailto):/i;

/** What was written, and the plain text of it for lists, search and older versions. */
export interface MessageText {
  readonly body: string;
  /** Not set for a text without any formatting information, such as one from an older version. */
  readonly written?: WrittenText | undefined;
}

/** Reads a stored message, or nothing when it was kept as text only. */
export function readWritten(value: unknown): WrittenText | undefined {
  return isWrittenText(value) ? value : undefined;
}

/** Reads a message as the app hands it over. Its plain text always says the same as the rest. */
export function readMessageText(params: Record<string, unknown>): MessageText {
  if (params["written"] === undefined) {
    return { body: typeof params["body"] === "string" ? params["body"] : "" };
  }
  const given = readWritten(params["written"]);
  if (given === undefined) throw new Error("This text could not be read");
  const lines = given.map((line) => ({
    ...line,
    spans: line.spans.map(({ href, ...span }) => {
      const text =
        line.kind === "item" || line.kind === "number"
          ? span.text.replaceAll(/\r\n?/g, "\n")
          : span.text.replaceAll(/[\r\n]+/g, " ");
      return href !== undefined && LINK_RE.test(href) ? { ...span, text, href } : { ...span, text };
    }),
  }));
  const written = trimWritten(lines);
  return { body: toPlainText(written), written };
}
