// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  computeCyclomaticComplexity,
  computeMaxNestingDepth,
  countLogicalLines,
  isReactComponentLabel,
} from "./metrics.ts";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../..");

function lintFixture(
  relativeFixturePath: string,
  source: string,
): {
  readonly status: number;
  readonly output: string;
} {
  const targetPath = NodePath.join(REPO_ROOT, relativeFixturePath);
  const createdDirs: Array<string> = [];
  let cursor = NodePath.dirname(targetPath);
  while (!NodeFS.existsSync(cursor)) {
    createdDirs.push(cursor);
    cursor = NodePath.dirname(cursor);
  }
  NodeFS.mkdirSync(NodePath.dirname(targetPath), { recursive: true });
  NodeFS.writeFileSync(targetPath, source, "utf8");
  try {
    const result = NodeChildProcess.spawnSync(
      "pnpm",
      ["vp", "lint", "--deny-warnings", relativeFixturePath],
      { cwd: REPO_ROOT, encoding: "utf8" },
    );
    return {
      status: result.status ?? 1,
      output: `${result.stdout}\n${result.stderr}`,
    };
  } finally {
    NodeFS.rmSync(targetPath, { force: true });
    for (const dir of createdDirs) {
      try {
        NodeFS.rmdirSync(dir);
      } catch {}
    }
  }
}

describe("lint metrics", () => {
  it("counts only non-blank, non-comment logical lines", () => {
    const sample = [
      "/** JSDoc header */",
      "",
      "/* multi-line",
      " * comment",
      " */",
      "const alpha = 1;",
      "const beta = 2;",
      "",
    ];
    expect(countLogicalLines(sample)).toBe(2);
  });

  it("distinguishes PascalCase React components in TSX from helper functions", () => {
    expect(isReactComponentLabel("apps/web/src/components/Demo.tsx", "DemoPanel")).toBe(true);
    expect(isReactComponentLabel("apps/web/src/components/Demo.tsx", "formatTitle")).toBe(false);
    expect(isReactComponentLabel("apps/server/src/teams/Demo.ts", "DemoPanel")).toBe(false);
  });

  it("computes cyclomatic complexity and max nesting depth accurately", () => {
    const syntheticFn = {
      type: "FunctionDeclaration",
      body: {
        type: "BlockStatement",
        body: [
          {
            type: "IfStatement",
            test: { type: "LogicalExpression", operator: "&&" },
            consequent: {
              type: "ForStatement",
              body: {
                type: "IfStatement",
                consequent: { type: "ReturnStatement" },
                alternate: null,
              },
            },
            alternate: null,
          },
        ],
      },
    };
    expect(computeCyclomaticComplexity(syntheticFn)).toBe(5);
    expect(computeMaxNestingDepth(syntheticFn)).toBe(3);
  });
});

describe("teamdust custom Oxlint plugin", () => {
  it("rejects generic junk-drawer filenames, double type assertions, stubs, and process.exit", () => {
    const suffix = `${process.pid}`;
    const badSource = [
      `export function stub${suffix}(input: string): number {`,
      '  if (input === "a") throw new Error("Not implemented");',
      '  if (input === "b") process.exit(1);',
      "  return input as unknown as number;",
      "}",
      "",
    ].join("\n");

    const result = lintFixture(`apps/web/src/lib/utils.ts`, badSource);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain("no-generic-filenames");
    expect(result.output).toContain("no-double-type-assertion");
    expect(result.output).toContain("no-todo-placeholder");
    expect(result.output).toContain("no-process-exit-in-lib");
  });

  it("rejects wrong filename casing and oversized functions in new modules", () => {
    const fillerLines = Array.from({ length: 65 }, (_, index) => `  total += ${index};`);
    const bloated = [
      "export function bloatedWork(): number {",
      "  let total = 0;",
      ...fillerLines,
      "  return total;",
      "}",
      "",
    ].join("\n");

    const result = lintFixture("apps/web/src/lib/BadCaseModule.ts", bloated);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain("file-naming-convention");
    expect(result.output).toContain("max-function-lines");
  });

  it("accepts a clean, focused domain module", () => {
    const clean = [
      "/** Formats a short display badge count. */",
      "export function formatBadgeCount(count: number): string {",
      "  if (count <= 0) return '';",
      "  if (count > 99) return '99+';",
      "  return String(count);",
      "}",
      "",
    ].join("\n");

    const tmpName = `probeClean${NodeOS.hostname().replace(/[^a-zA-Z0-9]/g, "")}${process.pid}.ts`;
    const result = lintFixture(`apps/web/src/lib/${tmpName}`, clean);
    expect(result.status).toBe(0);
  });
});
