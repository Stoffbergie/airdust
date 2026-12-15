import { describe, expect, it } from "vite-plus/test";

import {
  parseMessageCards,
  parseRichMessageHtml,
  sanitizeExternalUrl,
  sanitizeImageUrl,
} from "./richMessage.ts";

describe("richMessage", () => {
  it("strips XSS vectors including script, iframe, svg, javascript URLs, and SVG data images", () => {
    const html = [
      `<p>Hello <a href="javascript:alert(1)">bad</a> `,
      `<a href="https://example.com/docs">good</a></p>`,
      `<script>window.pwned = true</script>`,
      `<iframe src="https://evil.example"></iframe>`,
      `<svg onload="alert(1)"><text>nope</text></svg>`,
      `<img src="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" alt="badsvg" />`,
      `<img src="https://cdn.example.com/ok.png" alt="ok" onerror="alert(1)" />`,
    ].join("");

    const ast = parseRichMessageHtml(html);
    const serialized = JSON.stringify(ast);
    expect(serialized).not.toContain("javascript:");
    expect(serialized).not.toContain("pwned");
    expect(serialized).not.toContain("evil.example");
    expect(serialized).not.toContain("svg+xml");
    expect(serialized).not.toContain("onerror");
    expect(serialized).toContain("https://example.com/docs");
    expect(serialized).toContain("https://cdn.example.com/ok.png");
  });

  it("parses formatting, code blocks, lists, blockquotes, mentions, and strips Skype reply quotes", () => {
    const html = [
      `<blockquote itemscope="" itemtype="http://schema.skype.com/Reply" itemid="m-1"><strong itemprop="mri">Maya</strong><p itemprop="copymessagepiece">Old</p></blockquote>`,
      `<p><strong>Bold</strong> <em>italic</em> <s>strike</s> <code>inline()</code> <span itemtype="http://schema.skype.com/Mention" itemid="0">@Maya Lin</span></p>`,
      `<pre><code class="language-ts">const x = 1;\n</code></pre>`,
      `<ul><li>First</li><li>Second</li></ul>`,
      `<blockquote><p>Normal user quote</p></blockquote>`,
    ].join("");

    const ast = parseRichMessageHtml(html, {
      mentions: [{ mri: "8:orgid:maya", displayName: "Maya Lin" }],
    });
    expect(ast.some((n) => n.kind === "codeBlock" && n.language === "ts")).toBe(true);
    expect(ast.some((n) => n.kind === "list" && !n.ordered && n.items.length === 2)).toBe(true);
    expect(ast.some((n) => n.kind === "blockquote")).toBe(true);
    const serialized = JSON.stringify(ast);
    expect(serialized).not.toContain("Old");
    expect(serialized).toContain(`"kind":"mention"`);
    expect(serialized).toContain(`"mri":"8:orgid:maya"`);
  });

  it("validates external and image URLs strictly", () => {
    expect(sanitizeExternalUrl("https://github.com/Stoffbergie/teamdust")).toBe(
      "https://github.com/Stoffbergie/teamdust",
    );
    expect(sanitizeExternalUrl("mailto:dirk@stoff.dev")).toBe("mailto:dirk@stoff.dev");
    expect(sanitizeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeExternalUrl("data:text/html,<script>1</script>")).toBeNull();

    expect(sanitizeImageUrl("https://cdn.example.com/pic.png")).toBe(
      "https://cdn.example.com/pic.png",
    );
    expect(sanitizeImageUrl("data:image/png;base64,iVBORw0KGgo=")).toBe(
      "data:image/png;base64,iVBORw0KGgo=",
    );
    expect(sanitizeImageUrl("data:image/svg+xml;base64,PHN2Zz4=")).toBeNull();
    expect(sanitizeImageUrl("javascript:alert(1)")).toBeNull();
  });

  it("parses Teams Adaptive Cards and O365 Connector Cards safely", () => {
    const adaptive = {
      contentType: "application/vnd.microsoft.card.adaptive",
      content: {
        type: "AdaptiveCard",
        version: "1.4",
        body: [
          { type: "TextBlock", text: "CI Passed: teamdust #46", weight: "Bolder", size: "Medium" },
          { type: "TextBlock", text: "main · 42s", isSubtle: true },
          {
            type: "FactSet",
            facts: [
              { title: "Workflow", value: "Checks, tests & build" },
              { title: "Commit", value: "d7e778b" },
            ],
          },
        ],
        actions: [
          {
            type: "Action.OpenUrl",
            title: "View run",
            url: "https://github.com/Stoffbergie/teamdust/actions",
            style: "positive",
          },
          {
            type: "Action.OpenUrl",
            title: "Evil",
            url: "javascript:alert(1)",
          },
        ],
      },
    };

    const cards = parseMessageCards([adaptive]);
    expect(cards).toHaveLength(1);
    expect(cards[0]?.provider).toBe("GitHub");
    expect(cards[0]?.title).toBe("CI Passed: teamdust #46");
    expect(cards[0]?.subtitle).toBe("main · 42s");
    expect(cards[0]?.actions).toHaveLength(1);
    expect(cards[0]?.actions[0]?.title).toBe("View run");
    expect(cards[0]?.blocks.some((b) => b._tag === "Facts" && b.items.length === 2)).toBe(true);
  });
});
