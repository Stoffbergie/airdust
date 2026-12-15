import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import {
  buildForwardedMessageHtml,
  buildQuoteReplyHtml,
  buildTeamsMentionsPayload,
  classifyConversationKind,
  extractQuoteAndBody,
  formatFileSize,
  htmlToPlainText,
  injectTeamsMentionMarkup,
  normalizePreviewText,
  parseConsumptionHorizonMs,
  parseConsumptionHorizonReadAtMs,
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

  it("injects Teams mention markup with matching itemids and skips code tags", () => {
    const mentions = [
      { mri: "8:orgid:maya", displayName: "Maya Lin" },
      { mri: "8:orgid:liam", displayName: "Liam O'Connor" },
      { mri: "8:orgid:unused", displayName: "Unused Person" },
    ];
    const input = `<p>Hey @Liam O'Connor and @Maya Lin, ignore <code>@Maya Lin</code></p>`;
    const result = injectTeamsMentionMarkup(input, mentions);
    expect(result.activeMentions).toEqual([
      { mri: "8:orgid:liam", displayName: "Liam O'Connor" },
      { mri: "8:orgid:maya", displayName: "Maya Lin" },
    ]);
    expect(result.html).toContain(
      `<span itemtype="http://schema.skype.com/Mention" itemid="0">@Liam O&#39;Connor</span>`,
    );
    expect(result.html).toContain(
      `<span itemtype="http://schema.skype.com/Mention" itemid="1">@Maya Lin</span>`,
    );
    expect(result.html).toContain(`<code>@Maya Lin</code>`);
    const payload = buildTeamsMentionsPayload(result.activeMentions);
    expect(payload[0]?.itemid).toBe("0");
    expect(payload[0]?.mri).toBe("8:orgid:liam");
    expect(payload[1]?.itemid).toBe("1");
    expect(payload[1]?.mri).toBe("8:orgid:maya");
  });

  it("formats file sizes and builds forwarded message HTML cleanly", () => {
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(1536)).toBe("1.5 KB");
    expect(formatFileSize(2.5 * 1024 * 1024)).toBe("2.5 MB");
    const forwarded = buildForwardedMessageHtml({
      originalAuthor: "Maya Lin",
      sourceTitle: "Platform Core",
      originalText: "Benchmarks dropped to 1.8 ms",
      comment: "FYI for the release notes",
      attachments: [
        {
          id: "att-1",
          name: "report.pdf",
          contentType: "application/pdf",
          url: "https://acme.sharepoint.com/report.pdf",
          sizeBytes: 1024,
          isImage: false,
        },
      ],
      cards: [
        {
          id: "c-1",
          provider: "Linear",
          title: "ENG-412",
          subtitle: null,
          summary: "Linear ENG-412",
          accent: "accent",
          blocks: [],
          actions: [
            { title: "Open", url: "https://linear.app/acme/issue/ENG-412", style: "default" },
          ],
        },
      ],
    });
    expect(forwarded).toContain("FYI for the release notes");
    expect(forwarded).toContain("Forwarded from Maya Lin");
    expect(forwarded).toContain("Platform Core");
    expect(forwarded).toContain("report.pdf");
    expect(forwarded).toContain("https://acme.sharepoint.com/report.pdf");
    expect(forwarded).toContain("ENG-412");
    expect(forwarded).toContain("https://linear.app/acme/issue/ENG-412");

    const actionOnlyForward = buildForwardedMessageHtml({
      originalAuthor: "CI Bot",
      sourceTitle: "Releases",
      originalText: "",
      cards: [
        {
          id: "c-2",
          provider: "GitHub",
          title: null,
          subtitle: null,
          summary: null,
          accent: "good",
          blocks: [],
          actions: [
            {
              title: "View build",
              url: "https://github.com/Stoffbergie/teamdust/actions",
              style: "default",
            },
          ],
        },
      ],
    });
    expect(actionOnlyForward).toContain("View build");
    expect(actionOnlyForward).toContain("https://github.com/Stoffbergie/teamdust/actions");
  });

  it("parses message arrival and readAt segments from consumptionhorizon", () => {
    expect(parseConsumptionHorizonMs("1765792000000;1765792300000;1765792000000")).toBe(
      1765792000000,
    );
    expect(parseConsumptionHorizonReadAtMs("1765792000000;1765792300000;1765792000000")).toBe(
      1765792300000,
    );
    expect(parseConsumptionHorizonReadAtMs("1765792000000")).toBeNull();
    expect(parseConsumptionHorizonReadAtMs("1765792000000;0;1765792000000")).toBeNull();
  });
});
