// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

/** What was counted, by a name that says what it is, with the statements that took the most. */
export type SpeedMeasurements = Record<
  string,
  { readonly value: number; readonly heaviest?: ReadonlyArray<string> | undefined }
>;

/** What the name of a made-up home folder starts with, so that a real one is never written to. */
export const MADE_UP_HOME_PREFIX = "airdust-speed-check-";

const LIMITS_PATH = NodePath.join(import.meta.dirname, "limits.json");
/** Room for a small addition, or a newer SQLite. */
const ALLOWED_RISE = 1.1;

const execFile = NodeUtil.promisify(NodeChildProcess.execFile);

export function readSpeedLimits(): Record<string, number> {
  return JSON.parse(NodeFS.readFileSync(LIMITS_PATH, "utf8")) as Record<string, number>;
}

/** Lowers the limits of everything that got cheaper, and says what was done. Raises none. */
export function lowerSpeedLimits(measured: SpeedMeasurements): ReadonlyArray<string> {
  const limits = readSpeedLimits();
  const lowered = Object.entries(measured).filter(
    ([name, { value }]) => value < (limits[name] ?? Number.POSITIVE_INFINITY),
  );
  const newLimits = Object.fromEntries(lowered.map(([name, { value }]) => [name, value]));
  const nextLimits = { ...limits, ...newLimits };
  NodeFS.writeFileSync(LIMITS_PATH, `${JSON.stringify(nextLimits, null, 2)}\n`);
  return [
    ...lowered.map(
      ([name, { value }]) =>
        `Lowered ${name}: ${String(limits[name] ?? "new")} -> ${String(value)}`,
    ),
    ...describeSlowdowns(measured, nextLimits).map((slowdown) => `Not raised: ${slowdown}`),
  ];
}

/** Counts the work of Airdust in a process of its own, with a made-up home folder. */
export async function measureSpeed(): Promise<SpeedMeasurements> {
  const homeDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), MADE_UP_HOME_PREFIX));
  try {
    const script = NodePath.join(import.meta.dirname, "measureSpeed.ts");
    const env = { PATH: process.env["PATH"], HOME: homeDir, TZ: "UTC" };
    const { stdout } = await execFile(process.execPath, [script], { env });
    return JSON.parse(stdout) as SpeedMeasurements;
  } finally {
    NodeFS.rmSync(homeDir, { recursive: true, force: true });
  }
}

/** Says for each count above its limit how much worse it is, and what takes the most. */
export function describeSlowdowns(
  measured: SpeedMeasurements,
  limits: Record<string, number>,
): ReadonlyArray<string> {
  return Object.entries(measured).flatMap(([name, { value, heaviest = [] }]) => {
    const limit = limits[name];
    if (limit === undefined) return [`${name}: has no limit yet, now ${String(value)}`];
    if (value <= limit * ALLOWED_RISE) return [];
    const times = limit === 0 ? "" : ` (${(value / limit).toFixed(1)} times as much)`;
    const rise = `${name}: went from ${limit.toLocaleString("en")} to ${value.toLocaleString("en")}`;
    return [[`${rise}${times}`, ...heaviest.map((line) => `    ${line}`)].join("\n")];
  });
}
