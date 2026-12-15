// @effect-diagnostics nodeBuiltinImport:off globalConsole:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { RatchetData, RatchetEntry } from "./lint/metrics.ts";
import {
  createEmptyRatchet,
  encodeCeilings,
  normalizeCeilings,
  readRatchetFile,
} from "./lint/ratchetStore.ts";
import type {
  FunctionRatchetCategory,
  RatchetCategory,
  RatchetObservation,
} from "./lint/ratchetStore.ts";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "..");
const RATCHET_PATH = NodePath.join(import.meta.dirname, "lint/ratchet.json");
const SCALAR_CATEGORIES: ReadonlyArray<"fileLines" | "exportedComponents"> = [
  "fileLines",
  "exportedComponents",
];
const FUNCTION_CATEGORIES: ReadonlyArray<FunctionRatchetCategory> = [
  "functionLines",
  "functionComplexity",
  "nestingDepth",
];
const ALL_CATEGORIES: ReadonlyArray<RatchetCategory> = [
  ...SCALAR_CATEGORIES,
  ...FUNCTION_CATEGORIES,
];

function sortRecord<T>(record: Record<string, T>): Record<string, T> {
  const sorted: Record<string, T> = {};
  for (const key of Object.keys(record).sort()) {
    const value = record[key];
    if (value !== undefined) sorted[key] = value;
  }
  return sorted;
}

function buildCollectionConfig() {
  return {
    ignorePatterns: [
      "dist",
      "dist-electron",
      "node_modules",
      "pnpm-lock.yaml",
      "*.tsbuildinfo",
      "**/routeTree.gen.ts",
      "apps/mcp-pipe/target/**",
      "apps/mcp-pipe/src/manifest.json",
      "release/**",
    ],
    plugins: [],
    jsPlugins: [
      {
        name: "teamdust",
        specifier: NodePath.join(REPO_ROOT, "scripts/lint/teamdustPlugin.ts"),
      },
    ],
    rules: {
      "teamdust/max-file-lines": "error",
      "teamdust/max-function-lines": "error",
      "teamdust/max-function-complexity": "error",
      "teamdust/max-nesting-depth": "error",
      "teamdust/max-exported-components": "error",
    },
  };
}

function collectLiveObservations(): ReadonlyArray<RatchetObservation> {
  const tempDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "teamdust-ratchet-"));
  const tempFile = NodePath.join(tempDir, "observations.jsonl");
  const configPath = NodePath.join(tempDir, "oxlint.json");
  NodeFS.writeFileSync(tempFile, "", "utf8");
  NodeFS.writeFileSync(configPath, JSON.stringify(buildCollectionConfig()), "utf8");
  try {
    const result = NodeChildProcess.spawnSync("pnpm", ["vp", "lint", "-c", configPath, "--quiet"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      env: { ...process.env, TEAMDUST_RATCHET_COLLECT: tempFile },
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      throw new Error(
        `Structural measurement scan failed with exit code ${String(result.status)}; refusing to update ratchet.\n${result.stdout}\n${result.stderr}`,
      );
    }
    const raw = NodeFS.readFileSync(tempFile, "utf8");
    const observations: Array<RatchetObservation> = [];
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (trimmed !== "") observations.push(JSON.parse(trimmed) as RatchetObservation);
    }
    if (observations.length === 0) {
      throw new Error(
        `No structural measurements were collected from vp lint.\n${result.stdout}\n${result.stderr}`,
      );
    }
    return observations;
  } finally {
    NodeFS.rmSync(tempDir, { recursive: true, force: true });
  }
}

function buildLiveExceeding(observations: ReadonlyArray<RatchetObservation>): RatchetData {
  const result = createEmptyRatchet();
  const fnBuckets: Record<FunctionRatchetCategory, Map<string, Array<number>>> = {
    functionLines: new Map(),
    functionComplexity: new Map(),
    nestingDepth: new Map(),
  };

  for (const obs of observations) {
    if (obs.value <= obs.limit) continue;
    if (obs.category === "fileLines" || obs.category === "exportedComponents") {
      const prev = result[obs.category][obs.key] ?? 0;
      if (obs.value > prev) result[obs.category][obs.key] = obs.value;
    } else {
      const list = fnBuckets[obs.category].get(obs.key) ?? [];
      list.push(obs.value);
      fnBuckets[obs.category].set(obs.key, list);
    }
  }

  for (const category of FUNCTION_CATEGORIES) {
    for (const [key, values] of fnBuckets[category]) {
      const encoded = encodeCeilings(values);
      if (encoded !== undefined) result[category][key] = encoded;
    }
  }

  return {
    fileLines: sortRecord(result.fileLines),
    functionLines: sortRecord(result.functionLines),
    functionComplexity: sortRecord(result.functionComplexity),
    nestingDepth: sortRecord(result.nestingDepth),
    exportedComponents: sortRecord(result.exportedComponents),
  };
}

function compareCeilingLists(params: {
  readonly category: RatchetCategory;
  readonly key: string;
  readonly oldEntry: RatchetEntry | undefined;
  readonly newEntry: RatchetEntry | undefined;
  readonly regressions: Array<string>;
  readonly stale: Array<string>;
}): void {
  const oldList = normalizeCeilings(params.oldEntry);
  const newList = normalizeCeilings(params.newEntry);

  if (newList.length > oldList.length) {
    params.regressions.push(
      `[${params.category}] ${params.key}: new over-limit count (${newList.join(", ")}) exceeds ratcheted (${oldList.join(", ") || "none"})`,
    );
    return;
  }
  for (let index = 0; index < newList.length; index += 1) {
    const liveVal = newList[index] ?? 0;
    const oldVal = oldList[index] ?? 0;
    if (liveVal > oldVal) {
      params.regressions.push(
        `[${params.category}] ${params.key}: grew from (${oldList.join(", ")}) to (${newList.join(", ")})`,
      );
      return;
    }
  }
  const shrank =
    newList.length < oldList.length ||
    oldList.some((oldVal, index) => (newList[index] ?? 0) < oldVal);
  if (shrank) {
    params.stale.push(
      `[${params.category}] ${params.key}: shrank from (${oldList.join(", ")}) to (${newList.join(", ") || "within limit"})`,
    );
  }
}

function diffRatchet(committed: RatchetData, live: RatchetData) {
  const regressions: Array<string> = [];
  const stale: Array<string> = [];

  for (const category of ALL_CATEGORIES) {
    const oldMap = committed[category];
    const newMap = live[category];
    const keys = new Set([...Object.keys(oldMap), ...Object.keys(newMap)]);
    for (const key of keys) {
      compareCeilingLists({
        category,
        key,
        oldEntry: oldMap[key],
        newEntry: newMap[key],
        regressions,
        stale,
      });
    }
  }

  return { regressions, stale };
}

function writeRatchet(data: RatchetData): void {
  NodeFS.writeFileSync(RATCHET_PATH, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

function summarizeCounts(data: RatchetData): string {
  return ALL_CATEGORIES.map((cat) => `${cat}=${Object.keys(data[cat]).length}`).join(", ");
}

function main(): void {
  const args = new Set(process.argv.slice(2));
  const checkOnly = args.has("--check");

  const committed = readRatchetFile();
  const live = buildLiveExceeding(collectLiveObservations());
  const { regressions, stale } = diffRatchet(committed, live);

  if (regressions.length > 0) {
    console.error("Refusing to raise structural ratchet ceilings:");
    for (const item of regressions) console.error(`  - ${item}`);
    process.exit(1);
  }

  if (checkOnly) {
    if (stale.length > 0) {
      console.error("Stale entries in scripts/lint/ratchet.json (run `pnpm style:ratchet`):");
      for (const item of stale) console.error(`  - ${item}`);
      process.exit(1);
    }
    console.log(`Structural ratchet is tight (${summarizeCounts(committed)}).`);
    return;
  }

  if (stale.length === 0) {
    console.log(`Structural ratchet is already tight (${summarizeCounts(committed)}).`);
    return;
  }

  writeRatchet(live);
  console.log(`Tightened ${stale.length} ratchet entries (${summarizeCounts(live)}).`);
}

main();
