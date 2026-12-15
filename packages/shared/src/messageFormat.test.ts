import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import {
  buildQuoteReplyHtml,
  classifyConversationKind,
  extractQuoteAndBody,
  htmlToPlainText,
  normalizePreviewText,
  parseConsumptionHorizonMs,
} from "./messageFormat.ts";

describe("messageFormat", () => {
  it("strips script/style tags and preserves line breaks", () => {
    const html = "<p>Hello <b>world</b></p><script>alert(1)</script><p>Line two<br/>Line three</p>";
    expect(htmlToPlainText(html)).toBe("Hello world\nLine two\nLine three");
  });

  it("round-trips quote replies cleanly", () => {
    const html = buildQuoteReplyHtml({
      quoteMessageId: "msg-42",
      quoteAuthorName: "Maya Lin",
      quoteText: "Ship the SQLite cache today",
      replyHtml: "On it right now.",
    });
    const parsed = extractQuoteAndBody(html);
    expect(parsed.quote).toEqual({
      messageId: "msg-42",
      authorName: "Maya Lin",
      content: "Ship the SQLite cache today",
      timestamp: null,
    });
    expect(parsed.bodyText).toBe("On it right now.");
  });

  it("classifies Teams conversation ids", () => {
    expect(classifyConversationKind({ id: "19:abc_def@unq.gbl.spaces" })).toBe("dm");
    expect(classifyConversationKind({ id: "19:meeting_xyz@thread.v2" })).toBe("meeting");
    expect(classifyConversationKind({ id: "19:chan123@thread.tacv2" })).toBe("channel");
    expect(classifyConversationKind({ id: "19:group123@thread.v2" })).toBe("group");
  });

  it("parses consumption horizons safely", () => {
    expect(parseConsumptionHorizonMs("1734000000000;1734000005000;1734000000000")).toBe(
      1734000000000,
    );
    expect(parseConsumptionHorizonMs(null)).toBe(0);
    expect(parseConsumptionHorizonMs("invalid")).toBe(0);
  });

  it("never exceeds maxLength in normalizePreviewText", () => {
    fc.assert(
      fc.property(fc.string(), fc.integer({ min: 10, max: 200 }), (text, max) => {
        const preview = normalizePreviewText(text, max);
        expect(preview.length).toBeLessThanOrEqual(max);
      }),
    );
  });
});
