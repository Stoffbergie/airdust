import { describe, expect, it } from "vite-plus/test";

import {
  analyzeJsonPayload,
  parseMermaidDiagram,
  parseTabularPayload,
} from "./developerPayloads.ts";

describe("developerPayloads", () => {
  it("detects and pretty-prints minified JSON payloads without mutating big integers", () => {
    const raw = `{"service":"teamdust","latencyMs":1.8,"ok":true,"tags":["wal","fts5","rust"]}`;
    const info = analyzeJsonPayload(raw, "json");
    expect(info).not.toBeNull();
    expect(info?.isMinified).toBe(true);
    expect(info?.summary).toBe("4 keys");
    expect(info?.formatted).toContain('\n  "service": "teamdust"');
    expect(analyzeJsonPayload("not json at all", "json")).toBeNull();
    expect(analyzeJsonPayload(`{"id": 1234567890123456789, "ratio": 1.0}`, "json")).toBeNull();
    const fourSpace = `{\n    "a": 1\n}`;
    expect(analyzeJsonPayload(fourSpace, "json")?.isMinified).toBe(false);
    const deeplyNested = `${"[".repeat(10_000)}0${"]".repeat(10_000)}`;
    expect(() => analyzeJsonPayload(deeplyNested, "json")).not.toThrow();
    expect(analyzeJsonPayload(deeplyNested, "json")).toBeNull();
  });

  it("parses CSV and TSV tables with quoted commas without matching prose", () => {
    const csv = `Metric,Before,After\n"Cold start, ms",18.4,2.1\nFTS5 search,14.2,1.8`;
    const table = parseTabularPayload(csv, "csv");
    expect(table).toEqual({
      delimiter: "csv",
      headers: ["Metric", "Before", "After"],
      rows: [
        ["Cold start, ms", "18.4", "2.1"],
        ["FTS5 search", "14.2", "1.8"],
      ],
    });
    expect(
      parseTabularPayload("just a normal sentence, with a comma", null, { strictAutoDetect: true }),
    ).toBeNull();
    expect(
      parseTabularPayload("Hi team,\nThanks, all good.\nCheers, Dirk", null, {
        strictAutoDetect: true,
      }),
    ).toBeNull();
    expect(parseTabularPayload('A,B\nx,"hello\nworld,friend"', "csv")).toEqual({
      delimiter: "csv",
      headers: ["A", "B"],
      rows: [["x", "hello\nworld,friend"]],
    });
    expect(parseTabularPayload("A,B\n1,2\n,\n3,4", "csv")).toEqual({
      delimiter: "csv",
      headers: ["A", "B"],
      rows: [
        ["1", "2"],
        ["", ""],
        ["3", "4"],
      ],
    });
    expect(parseTabularPayload('A,B\nx,"unclosed', "csv")).toBeNull();
  });

  it("parses Mermaid flowcharts, state transitions, chained edges, and sequence diagrams", () => {
    const flow = parseMermaidDiagram(
      `flowchart LR\n  A[Teams Trouter] -->|event| B(Effect Server) --> C[(SQLite WAL)]`,
    );
    expect(flow?.kind).toBe("flowchart");
    if (flow?.kind === "flowchart") {
      expect(flow.direction).toBe("LR");
      expect(flow.nodes).toHaveLength(3);
      expect(flow.edges).toHaveLength(2);
      expect(flow.edges[0]?.label).toBe("event");
    }

    const state = parseMermaidDiagram(
      `stateDiagram-v2\n  [*] --> Idle\n  Idle --> Running : start\n  Running --> [*]`,
    );
    expect(state?.kind).toBe("flowchart");
    if (state?.kind === "flowchart") {
      expect(state.edges).toHaveLength(3);
      expect(state.edges[0]?.from).toBe("__start__");
      expect(state.edges[1]?.label).toBe("start");
      expect(state.edges[2]?.to).toBe("__end__");
      expect(state.nodes.some((n) => n.id === "__start__" && n.label === "Start")).toBe(true);
      expect(state.nodes.some((n) => n.id === "__end__" && n.label === "End")).toBe(true);
    }

    expect(parseMermaidDiagram(`flowchart RL\n  A --> B`)).toBeNull();
    const oversized = [
      "flowchart TD",
      ...Array.from({ length: 45 }, (_, i) => `N${i} --> N${i + 1}`),
    ].join("\n");
    expect(parseMermaidDiagram(oversized)).toBeNull();

    const seq = parseMermaidDiagram(
      `sequenceDiagram\n  participant C as Client\n  participant S as Server\n  C->>S: messages.send\n  S-->>C: ack`,
    );
    expect(seq?.kind).toBe("sequence");
    if (seq?.kind === "sequence") {
      expect(seq.participants).toHaveLength(2);
      expect(seq.messages).toHaveLength(2);
      expect(seq.messages[1]?.dashed).toBe(true);
    }
  });
});
