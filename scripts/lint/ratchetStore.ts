// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { RatchetData, RatchetEntry } from "./metrics.ts";

export type RatchetCategory = keyof RatchetData;
export type FunctionRatchetCategory = "functionLines" | "functionComplexity" | "nestingDepth";

export interface RatchetObservation {
  readonly category: RatchetCategory;
  readonly key: string;
  readonly value: number;
  readonly limit: number;
}

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../..");
const RATCHET_PATH = NodePath.join(import.meta.dirname, "ratchet.json");

let cachedRatchet: RatchetData | null = null;

/** Creates an empty mutable ratchet structure. */
export function createEmptyRatchet(): {
  fileLines: Record<string, number>;
  functionLines: Record<string, RatchetEntry>;
  functionComplexity: Record<string, RatchetEntry>;
  nestingDepth: Record<string, RatchetEntry>;
  exportedComponents: Record<string, number>;
} {
  return {
    fileLines: {},
    functionLines: {},
    functionComplexity: {},
    nestingDepth: {},
    exportedComponents: {},
  };
}

/** Reads the committed ratchet JSON from disk without caching. */
export function readRatchetFile(): RatchetData {
  if (!NodeFS.existsSync(RATCHET_PATH)) return createEmptyRatchet();
  const parsed = JSON.parse(NodeFS.readFileSync(RATCHET_PATH, "utf8")) as Partial<RatchetData>;
  return {
    fileLines: parsed.fileLines ?? {},
    functionLines: parsed.functionLines ?? {},
    functionComplexity: parsed.functionComplexity ?? {},
    nestingDepth: parsed.nestingDepth ?? {},
    exportedComponents: parsed.exportedComponents ?? {},
  };
}

/** Normalizes a ratchet entry into a descending list of ceilings. */
export function normalizeCeilings(entry: RatchetEntry | undefined): ReadonlyArray<number> {
  if (entry === undefined) return [];
  if (typeof entry === "number") return [entry];
  return [...entry].sort((a, b) => b - a);
}

/** Encodes a descending list of over-limit values into a compact ratchet entry. */
export function encodeCeilings(values: ReadonlyArray<number>): RatchetEntry | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => b - a);
  return sorted.length === 1 ? sorted[0] : sorted;
}

/** Converts an absolute file path into a repo-relative POSIX path. */
export function toRepoRelative(filePath: string): string {
  const root = process.env["TEAMDUST_LINT_ROOT"] || REPO_ROOT;
  const absolute = NodePath.isAbsolute(filePath) ? filePath : NodePath.resolve(root, filePath);
  return NodePath.relative(root, absolute).split(NodePath.sep).join("/");
}

/** Loads the cached structural ratchet baseline for lint execution. */
export function loadCachedRatchet(): RatchetData {
  if (cachedRatchet === null) {
    cachedRatchet = readRatchetFile();
  }
  return cachedRatchet;
}

/** Records a structural measurement when `scripts/styleRatchet.ts` runs in collection mode. */
export function recordObservation(observation: RatchetObservation): void {
  const target = process.env["TEAMDUST_RATCHET_COLLECT"];
  if (!target) return;
  NodeFS.appendFileSync(target, `${JSON.stringify(observation)}\n`, "utf8");
}

/** Evaluates a scalar file-level ratchet metric. */
export function evaluateScalarRatchet(params: {
  readonly category: "fileLines" | "exportedComponents";
  readonly key: string;
  readonly value: number;
  readonly limit: number;
  readonly growHint: string;
  readonly subject: string;
  readonly unit: string;
}): string | null {
  recordObservation({
    category: params.category,
    key: params.key,
    value: params.value,
    limit: params.limit,
  });

  if (process.env["TEAMDUST_RATCHET_COLLECT"]) return null;

  const ceiling = loadCachedRatchet()[params.category][params.key];
  const effectiveLimit = ceiling ?? params.limit;

  if (params.value > effectiveLimit) {
    const scope =
      ceiling !== undefined
        ? `grew past ratcheted ceiling ${ceiling} (target <= ${params.limit})`
        : `exceeds limit ${params.limit}`;
    return `${params.subject} is ${params.value} ${params.unit}, which ${scope}. ${params.growHint}`;
  }

  if (ceiling !== undefined && params.value < ceiling) {
    return `${params.subject} shrank from ratcheted ceiling ${ceiling} to ${params.value} ${params.unit}. Run \`pnpm style:ratchet\` to lock in the improvement.`;
  }

  return null;
}

/** Returns whether a repo-relative path points to a test file. */
export function isTestFile(relPath: string): boolean {
  return relPath.endsWith(".test.ts") || relPath.endsWith(".test.tsx");
}
