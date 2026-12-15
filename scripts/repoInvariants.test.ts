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
    /(?:import|export)\s+(?:type\s+)?[\s\S]*?\s+from\s+["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)/g;
  for (const match of source.matchAll(pattern)) {
    const spec = match[1] ?? match[2];
    if (spec !== undefined) specifiers.push(spec);
  }
  return specifiers;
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
            `${rel(file)} imports "${spec}" (contracts may only import effect/Schema, effect/rpc/*, or relative files; move runtime code to packages/shared or apps/server)`,
          );
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("enforces subpath exports and no barrel in packages/shared", () => {
    const sharedDir = NodePath.join(REPO_ROOT, "packages/shared");
    const indexPath = NodePath.join(sharedDir, "src/index.ts");
    expect(
      NodeFS.existsSync(indexPath),
      "Remove packages/shared/src/index.ts; use explicit subpath exports in packages/shared/package.json.",
    ).toBe(false);

    const pkg = JSON.parse(
      NodeFS.readFileSync(NodePath.join(sharedDir, "package.json"), "utf8"),
    ) as {
      exports?: Record<string, unknown>;
    };
    const exportKeys = Object.keys(pkg.exports ?? {}).sort();
    expect(
      exportKeys.includes("."),
      'Remove "." barrel export from packages/shared/package.json; expose individual ./<module> subpaths.',
    ).toBe(false);

    const moduleFiles = walkSourceFiles(NodePath.join(sharedDir, "src"), [".ts"])
      .filter((file) => !file.endsWith(".test.ts"))
      .map((file) => `./${NodePath.basename(file, ".ts")}`)
      .sort();

    expect(exportKeys).toEqual(moduleFiles);

    const nodeImports: Array<string> = [];
    for (const file of walkSourceFiles(NodePath.join(sharedDir, "src"), [".ts"])) {
      const source = NodeFS.readFileSync(file, "utf8");
      for (const spec of collectImportSpecifiers(source)) {
        if (spec.startsWith("node:")) {
          nodeImports.push(`${rel(file)} imports "${spec}" (keep Node APIs in apps/server)`);
        }
      }
    }
    expect(nodeImports).toEqual([]);
  });

  it("keeps SQLite and Teams internal adapters behind their server boundaries", () => {
    const allowedSqlite = new Set([
      "apps/server/src/store/CacheDb.ts",
      "apps/server/src/teams/tokenStore.ts",
    ]);
    const internalTeamsModules = [
      "TeamsApi",
      "LiveTeamsService",
      "tokenStore",
      "TrouterClient",
      "teamsMessageParser",
    ];
    const teamsEndpoints = [
      "chatsvc",
      "trouter.teams.microsoft.com",
      "api.spaces.skype.com",
      "com.microsoft.teams2",
    ];

    const files = walkSourceFiles(NodePath.join(REPO_ROOT, "apps/server/src"), [".ts"]);
    const violations: Array<string> = [];

    for (const file of files) {
      const path = rel(file);
      const source = NodeFS.readFileSync(file, "utf8");
      const specs = collectImportSpecifiers(source);

      for (const spec of specs) {
        if (spec === "node:sqlite" && !allowedSqlite.has(path)) {
          violations.push(
            `${path} imports "node:sqlite"; route cache queries through apps/server/src/store/CacheDb.ts`,
          );
        }
        if (
          !path.startsWith("apps/server/src/teams/") &&
          internalTeamsModules.some((name) => spec.includes(name))
        ) {
          violations.push(
            `${path} imports "${spec}"; depend on apps/server/src/teams/TeamsService.ts or TeamsLayer.ts instead`,
          );
        }
      }

      if (!path.startsWith("apps/server/src/teams/") && !path.endsWith(".test.ts")) {
        for (const marker of teamsEndpoints) {
          if (source.includes(marker)) {
            violations.push(
              `${path} references Teams internal endpoint "${marker}"; keep Teams protocol details inside apps/server/src/teams/`,
            );
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("keeps apps/web isolated from Node and server internals", () => {
    const files = walkSourceFiles(NodePath.join(REPO_ROOT, "apps/web/src"), [".ts", ".tsx"]);
    const violations: Array<string> = [];
    for (const file of files) {
      const source = NodeFS.readFileSync(file, "utf8");
      for (const spec of collectImportSpecifiers(source)) {
        if (
          spec.startsWith("node:") ||
          spec.startsWith("@teamdust/server") ||
          spec.includes("apps/server")
        ) {
          violations.push(
            `${rel(file)} imports "${spec}"; apps/web must talk to apps/server through @teamdust/contracts RPCs`,
          );
        }
      }
    }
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
