// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "..");

function walkSourceFiles(dir: string, extensions: ReadonlyArray<string>): Array<string> {
  const results: Array<string> = [];
  if (!NodeFS.existsSync(dir)) return results;
  for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === "node_modules" ||
      entry.name === "dist" ||
      entry.name === "dist-electron" ||
      entry.name === "target" ||
      entry.name === "routeTree.gen.ts"
    ) {
      continue;
    }
    const full = NodePath.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkSourceFiles(full, extensions));
    } else if (extensions.some((ext) => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results.sort();
}

function rel(filePath: string): string {
  return NodePath.relative(REPO_ROOT, filePath).split(NodePath.sep).join("/");
}

function collectImportSpecifiers(source: string): Array<string> {
  const specifiers: Array<string> = [];
  const pattern =
    /\bimport\s+["']([^"']+)["']|(?:import|export)\s+(?:type\s+)?[^;]*?\s+from\s+["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;
  for (const match of source.matchAll(pattern)) {
    const spec = match[1] ?? match[2] ?? match[3];
    if (spec !== undefined) specifiers.push(spec);
  }
  return specifiers;
}

function collectSubpathViolations(packageDir: string): Array<string> {
  const violations: Array<string> = [];
  const fullDir = NodePath.join(REPO_ROOT, packageDir);
  if (NodeFS.existsSync(NodePath.join(fullDir, "src/index.ts"))) {
    violations.push(`${packageDir}/src/index.ts must not exist; use explicit subpath exports.`);
  }
  const pkg = JSON.parse(NodeFS.readFileSync(NodePath.join(fullDir, "package.json"), "utf8")) as {
    exports?: Record<string, unknown>;
  };
  const exportKeys = Object.keys(pkg.exports ?? {}).sort();
  if (exportKeys.includes(".")) {
    violations.push(`${packageDir}/package.json must not expose a "." barrel export.`);
  }
  const moduleFiles = walkSourceFiles(NodePath.join(fullDir, "src"), [".ts"])
    .filter((file) => !file.endsWith(".test.ts"))
    .map((file) => `./${NodePath.relative(NodePath.join(fullDir, "src"), file).slice(0, -3)}`)
    .sort();
  if (JSON.stringify(exportKeys) !== JSON.stringify(moduleFiles)) {
    violations.push(
      `${packageDir}/package.json exports (${exportKeys.join(", ")}) must match src modules (${moduleFiles.join(", ")}).`,
    );
  }
  return violations;
}

describe("repository architecture invariants", () => {
  it("keeps packages/contracts limited to Effect schemas, RPCs, and relative exports", () => {
    const files = walkSourceFiles(NodePath.join(REPO_ROOT, "packages/contracts/src"), [".ts"]);
    const violations: Array<string> = [];
    for (const file of files) {
      const source = NodeFS.readFileSync(file, "utf8");
      for (const spec of collectImportSpecifiers(source)) {
        const allowed =
          spec.startsWith("./") || spec === "effect/Schema" || spec.startsWith("effect/rpc/");
        if (!allowed) {
          violations.push(
            `${rel(file)} imports "${spec}" (contracts may only import effect/Schema, effect/rpc/*, or relative files)`,
          );
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("enforces subpath exports and no barrel in packages/shared and packages/client-runtime", () => {
    const violations = [
      ...collectSubpathViolations("packages/shared"),
      ...collectSubpathViolations("packages/client-runtime"),
    ];
    expect(violations).toEqual([]);
  });

  it("forbids non-JSDoc comments in TypeScript source files", () => {
    const roots = [
      NodePath.join(REPO_ROOT, "packages"),
      NodePath.join(REPO_ROOT, "apps"),
      NodePath.join(REPO_ROOT, "scripts"),
    ];
    const allowedDirective = /^\s*\/\/\s*(?:@effect-diagnostics|oxlint-disable|@ts-|\/)/;
    const violations: Array<string> = [];

    for (const root of roots) {
      for (const file of walkSourceFiles(root, [".ts", ".tsx"])) {
        const lines = NodeFS.readFileSync(file, "utf8").split("\n");
        for (let index = 0; index < lines.length; index += 1) {
          const line = lines[index] ?? "";
          if (/^\s*\/\//.test(line) && !allowedDirective.test(line)) {
            violations.push(
              `${rel(file)}:${index + 1} standalone // comment (remove comment; use clear code or JSDoc /** ... */ on public APIs)`,
            );
          }
          if (/^\s*\/\*[^*]/.test(line)) {
            violations.push(
              `${rel(file)}:${index + 1} non-JSDoc /* */ block comment (remove comment or use /** ... */ on public APIs)`,
            );
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
