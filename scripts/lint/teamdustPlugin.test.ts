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
const PLUGIN_SPECIFIER = NodePath.join(REPO_ROOT, "scripts/lint/teamdustPlugin.ts");

function lintFixture(
  relativeFixturePath: string,
  source: string,
): {
  readonly status: number;
  readonly output: string;
} {
  const tempRoot = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "teamdust-lint-fixture-"));
  const targetPath = NodePath.join(tempRoot, relativeFixturePath);
  const configPath = NodePath.join(tempRoot, "oxlint.json");
  NodeFS.mkdirSync(NodePath.dirname(targetPath), { recursive: true });
  NodeFS.writeFileSync(targetPath, source, "utf8");
  NodeFS.writeFileSync(
    configPath,
    JSON.stringify({
      plugins: [],
      jsPlugins: [{ name: "teamdust", specifier: PLUGIN_SPECIFIER }],
      rules: {
        "teamdust/no-generic-filenames": "error",
        "teamdust/file-naming-convention": "error",
        "teamdust/no-double-type-assertion": "error",
        "teamdust/no-todo-placeholder": "error",
        "teamdust/no-process-exit-in-lib": "error",
        "teamdust/max-file-lines": "error",
        "teamdust/max-function-lines": "error",
        "teamdust/max-function-complexity": "error",
        "teamdust/max-nesting-depth": "error",
        "teamdust/max-exported-components": "error",
      },
    }),
    "utf8",
  );
  try {
    const result = NodeChildProcess.spawnSync(
      "pnpm",
      ["vp", "lint", "-c", configPath, "--deny-warnings", targetPath],
      {
        cwd: REPO_ROOT,
        encoding: "utf8",
        env: { ...process.env, TEAMDUST_LINT_ROOT: tempRoot },
      },
    );
    return {
      status: result.status ?? 1,
      output: `${result.stdout}\n${result.stderr}`,
    };
  } finally {
    NodeFS.rmSync(tempRoot, { recursive: true, force: true });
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

    const result = lintFixture("apps/web/src/lib/utils.ts", badSource);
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

  it("counts default, specifier, and multi-declarator exported components and allows component tests", () => {
    const multiExport = [
      "function Panel() { return <div />; }",
      "const Header = () => <header />;",
      "export default function Shell() { return <section />; }",
      "export { Panel, Header };",
      "",
    ].join("\n");

    const multiResult = lintFixture("apps/web/src/components/MultiPanel.tsx", multiExport);
    expect(multiResult.status).not.toBe(0);
    expect(multiResult.output).toContain("max-exported-components");

    const testResult = lintFixture(
      "apps/web/src/components/ThreadPane.test.tsx",
      "export function TestWrapper() { return <div />; }\n",
    );
    expect(testResult.status).toBe(0);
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

    const result = lintFixture("apps/web/src/lib/badgeCount.ts", clean);
    expect(result.status).toBe(0);
  });
});
