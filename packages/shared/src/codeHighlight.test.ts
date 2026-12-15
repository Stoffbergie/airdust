import { describe, expect, it } from "vite-plus/test";

import { tokenizeCode } from "./codeHighlight.ts";

describe("codeHighlight", () => {
  it("tokenizes SQL keywords, strings, and comments linearly", () => {
    const lines = tokenizeCode("-- fast index\nSELECT * FROM messages WHERE id = 'abc';", "sql");
    expect(lines).toHaveLength(2);
    expect(lines[0]?.tokens).toEqual([{ kind: "comment", text: "-- fast index" }]);
    expect(lines[1]?.tokens.some((t) => t.kind === "keyword" && t.text === "SELECT")).toBe(true);
    expect(lines[1]?.tokens.some((t) => t.kind === "string" && t.text === "'abc'")).toBe(true);
  });

  it("highlights TypeScript keywords, PascalCase types, numbers, and strings", () => {
    const lines = tokenizeCode(`const count: CacheDb = 42; // ok`, "ts");
    const tokens = lines[0]?.tokens ?? [];
    expect(tokens.some((t) => t.kind === "keyword" && t.text === "const")).toBe(true);
    expect(tokens.some((t) => t.kind === "type" && t.text === "CacheDb")).toBe(true);
    expect(tokens.some((t) => t.kind === "number" && t.text === "42")).toBe(true);
    expect(tokens.some((t) => t.kind === "comment" && t.text === "// ok")).toBe(true);
  });

  it("detects and classifies unified diff lines automatically without misclassifying lists or SQL", () => {
    const diff = ["@@ -1,2 +1,2 @@", "-const oldVal = 1;", "+const newVal = 2;"].join("\n");
    const lines = tokenizeCode(diff, null);
    expect(lines[0]?.lineKind).toBe("hunk");
    expect(lines[1]?.lineKind).toBe("del");
    expect(lines[2]?.lineKind).toBe("add");

    const bullets = tokenizeCode("- install deps\n- run tests", null);
    expect(bullets.every((line) => line.lineKind === "normal")).toBe(true);

    const sqlComments = tokenizeCode("SELECT 1;\n-- note\n-- note2", null);
    expect(sqlComments.every((line) => line.lineKind === "normal")).toBe(true);
  });

  it("does not treat // as comments in shell, yaml, python, sql, or URLs", () => {
    const bash = tokenizeCode("curl https://example.com/api", "bash");
    expect(bash[0]?.tokens.some((t) => t.kind === "comment")).toBe(false);

    const yaml = tokenizeCode("url: https://example.com", "yaml");
    expect(yaml[0]?.tokens.some((t) => t.kind === "comment")).toBe(false);

    const py = tokenizeCode("result = a // b", "python");
    expect(py[0]?.tokens.some((t) => t.kind === "comment")).toBe(false);
  });
});
