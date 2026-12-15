// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalDate:off -- Unified correctness, test, bundle, store, and live browser performance gate for Teamdust.
import * as NodeChildProcess from "node:child_process";
import * as NodeFs from "node:fs";
import * as NodePath from "node:path";

import { runBundleSuite } from "./bundles.ts";
import { runNavSuite } from "./navBench.ts";
import { runStoreSuite } from "./storeBench.ts";
import { runTestsSuite } from "./testsBench.ts";
import {
  formatMetric,
  roundMetric,
  type BaselineFile,
  type BudgetEntry,
  type MetricCheck,
  type MetricSample,
  type SuiteName,
} from "./types.ts";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../..");
const BASELINE_PATH = NodePath.join(import.meta.dirname, "baseline.json");
const ALL_SUITES: ReadonlyArray<SuiteName> = ["tests", "bundles", "store", "nav"];

interface EvaluatedMetric {
  readonly sample: MetricSample;
  readonly budget: BudgetEntry | undefined;
  readonly passed: boolean;
  readonly deltaText: string;
}

function isSuiteName(value: string): value is SuiteName {
  return value === "tests" || value === "bundles" || value === "store" || value === "nav";
}

function parseSuites(argv: ReadonlyArray<string>): ReadonlySet<SuiteName> {
  const onlyArg = argv.find((arg) => arg.startsWith("--only="));
  if (onlyArg !== undefined) {
    const rawNames = onlyArg
      .slice("--only=".length)
      .split(",")
      .map((name) => name.trim())
      .filter((name) => name.length > 0);
    const unknown = rawNames.filter((name) => !isSuiteName(name));
    if (unknown.length > 0 || rawNames.length === 0) {
      throw new Error(
        `Invalid --only suite selection (${onlyArg}). Valid suites: ${ALL_SUITES.join(", ")}.`,
      );
    }
    return new Set(rawNames.filter(isSuiteName));
  }
  const suites = new Set<SuiteName>(ALL_SUITES);
  if (argv.includes("--skip-browser")) suites.delete("nav");
  return suites;
}

function runQualityStep(id: string, command: string, args: ReadonlyArray<string>): MetricCheck {
  const started = performance.now();
  const result = NodeChildProcess.spawnSync(command, args, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  const elapsedSec = ((performance.now() - started) / 1000).toFixed(2);
  if (result.status === 0) {
    return {
      id,
      group: "quality",
      passed: true,
      detail: `${command} ${args.join(" ")} passed in ${elapsedSec}s`,
    };
  }
  const tail = (result.stderr.trim() || result.stdout.trim()).split("\n").slice(-3).join(" | ");
  return {
    id,
    group: "quality",
    passed: false,
    detail: tail.slice(0, 220) || `Exited with status ${String(result.status)}`,
  };
}

function defaultBudgetMax(sample: MetricSample): number {
  if (sample.unit === "count") return Math.round(sample.value) + 2;
  if (sample.unit === "KB")
    return roundMetric(Math.max(sample.value * 1.2, sample.value + 10), "KB");
  return roundMetric(Math.max(sample.value * 2, sample.value + 10), "ms");
}

function loadBaseline(): BaselineFile {
  if (!NodeFs.existsSync(BASELINE_PATH)) {
    return { updatedAt: "", metrics: {} };
  }
  return JSON.parse(NodeFs.readFileSync(BASELINE_PATH, "utf8")) as BaselineFile;
}

function deltaLabel(sample: MetricSample, budget: BudgetEntry | undefined): string {
  if (budget === undefined) return "new";
  if (budget.baseline === 0) {
    return sample.value === 0 ? "0" : `+${formatMetric(sample.value, sample.unit)}`;
  }
  const pct = ((sample.value - budget.baseline) / budget.baseline) * 100;
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(0)}%`;
}

function renderMarkdown(
  evaluated: ReadonlyArray<EvaluatedMetric>,
  checks: ReadonlyArray<MetricCheck>,
  totalMs: number,
): string {
  const lines: Array<string> = [
    `## Teamdust Correctness & Performance Gate (${(totalMs / 1000).toFixed(1)} s)`,
    "",
    "| Metric | Measured | Baseline | Budget | Delta | Status |",
    "| --- | ---: | ---: | ---: | ---: | :---: |",
  ];
  for (const row of evaluated) {
    const measured = formatMetric(row.sample.value, row.sample.unit);
    const baseline =
      row.budget === undefined ? "n/a" : formatMetric(row.budget.baseline, row.sample.unit);
    const limit =
      row.budget === undefined ? "n/a" : `<= ${formatMetric(row.budget.max, row.sample.unit)}`;
    const status = row.passed ? "PASS" : "**FAIL**";
    lines.push(
      `| \`${row.sample.id}\` | ${measured} | ${baseline} | ${limit} | ${row.deltaText} | ${status} |`,
    );
  }
  lines.push("", "| Invariant Check | Detail | Status |", "| --- | --- | :---: |");
  for (const check of checks) {
    lines.push(`| \`${check.id}\` | ${check.detail} | ${check.passed ? "PASS" : "**FAIL**"} |`);
  }
  return `${lines.join("\n")}\n`;
}

function printTerminalReport(
  evaluated: ReadonlyArray<EvaluatedMetric>,
  checks: ReadonlyArray<MetricCheck>,
  totalMs: number,
): void {
  const idWidth = Math.max(
    28,
    ...evaluated.map((row) => row.sample.id.length),
    ...checks.map((check) => check.id.length),
  );
  console.log(`\nTeamdust Correctness & Performance Gate (${(totalMs / 1000).toFixed(1)}s)`);
  console.log(
    `${"Metric".padEnd(idWidth)}  ${"Measured".padStart(10)}  ${"Baseline".padStart(10)}  ${"Budget".padStart(12)}  ${"Delta".padStart(7)}  Status`,
  );
  console.log("-".repeat(idWidth + 56));
  for (const row of evaluated) {
    const measured = formatMetric(row.sample.value, row.sample.unit);
    const baseline =
      row.budget === undefined ? "n/a" : formatMetric(row.budget.baseline, row.sample.unit);
    const limit =
      row.budget === undefined ? "n/a" : `<= ${formatMetric(row.budget.max, row.sample.unit)}`;
    const status = row.passed ? "PASS" : "FAIL";
    console.log(
      `${row.sample.id.padEnd(idWidth)}  ${measured.padStart(10)}  ${baseline.padStart(10)}  ${limit.padStart(12)}  ${row.deltaText.padStart(7)}  ${status}`,
    );
  }
  console.log("");
  for (const check of checks) {
    console.log(`${check.passed ? "PASS" : "FAIL"}  ${check.id.padEnd(idWidth)}  ${check.detail}`);
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const updateBaseline = argv.includes("--update-baseline");
  const fullMode = argv.includes("--full");
  const jsonOutput = argv.includes("--json");
  const suites = parseSuites(argv);
  const startedAt = performance.now();

  const samples: Array<MetricSample> = [];
  const checks: Array<MetricCheck> = [];

  if (fullMode) {
    checks.push(runQualityStep("quality.fmt", "pnpm", ["fmt:check"]));
    checks.push(runQualityStep("quality.lint", "pnpm", ["lint"]));
    checks.push(runQualityStep("quality.typecheck", "pnpm", ["typecheck"]));
    checks.push(runQualityStep("quality.build", "pnpm", ["build"]));
  }

  if (suites.has("tests")) {
    const output = runTestsSuite(REPO_ROOT);
    samples.push(...output.samples);
    checks.push(...output.checks);
  }
  if (suites.has("bundles")) {
    const output = runBundleSuite(REPO_ROOT);
    samples.push(...output.samples);
    checks.push(...output.checks);
  }
  if (suites.has("store")) {
    const output = runStoreSuite();
    samples.push(...output.samples);
    checks.push(...output.checks);
  }
  if (suites.has("nav")) {
    const output = await runNavSuite(REPO_ROOT);
    samples.push(...output.samples);
    checks.push(...output.checks);
  }

  const totalMs = performance.now() - startedAt;
  const baselineFile = loadBaseline();

  if (updateBaseline) {
    const nextMetrics: Record<string, BudgetEntry> = { ...baselineFile.metrics };
    for (const sample of samples) {
      const existing = nextMetrics[sample.id];
      if (existing !== undefined) {
        nextMetrics[sample.id] = { ...existing, baseline: sample.value };
      } else {
        nextMetrics[sample.id] = {
          baseline: sample.value,
          max: defaultBudgetMax(sample),
          unit: sample.unit,
          description: sample.detail ?? sample.id,
        };
      }
    }
    const updated: BaselineFile = {
      updatedAt: new Date().toISOString().slice(0, 10),
      metrics: nextMetrics,
    };
    NodeFs.writeFileSync(BASELINE_PATH, `${JSON.stringify(updated, null, 2)}\n`);
    if (!jsonOutput) {
      console.log(`Updated baseline values in ${BASELINE_PATH}`);
    }
  }

  const activeBaseline = updateBaseline ? loadBaseline() : baselineFile;
  const evaluated: ReadonlyArray<EvaluatedMetric> = samples.map((sample) => {
    const budget = activeBaseline.metrics[sample.id];
    const passed = budget === undefined ? true : sample.value <= budget.max;
    return {
      sample,
      budget,
      passed,
      deltaText: deltaLabel(sample, budget),
    };
  });

  if (jsonOutput) {
    console.log(
      JSON.stringify(
        {
          totalMs: Math.round(totalMs),
          passed: evaluated.every((row) => row.passed) && checks.every((check) => check.passed),
          metrics: evaluated.map((row) => ({
            id: row.sample.id,
            group: row.sample.group,
            value: row.sample.value,
            unit: row.sample.unit,
            baseline: row.budget?.baseline ?? null,
            max: row.budget?.max ?? null,
            delta: row.deltaText,
            passed: row.passed,
            detail: row.sample.detail ?? null,
          })),
          checks,
        },
        null,
        2,
      ),
    );
  } else {
    printTerminalReport(evaluated, checks, totalMs);
  }

  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath !== undefined && summaryPath !== "") {
    NodeFs.appendFileSync(summaryPath, renderMarkdown(evaluated, checks, totalMs));
  }

  const failedMetrics = evaluated.filter((row) => !row.passed);
  const failedChecks = checks.filter((check) => !check.passed);
  if (failedMetrics.length > 0 || failedChecks.length > 0) {
    if (!jsonOutput) {
      console.error("\nREGRESSION OR CHECK FAILURE DETECTED:");
      for (const row of failedMetrics) {
        const measured = formatMetric(row.sample.value, row.sample.unit);
        const limit =
          row.budget === undefined ? "n/a" : formatMetric(row.budget.max, row.sample.unit);
        const why = row.budget?.description ?? "";
        console.error(`  - ${row.sample.id}: measured ${measured} > budget ${limit}. ${why}`);
      }
      for (const check of failedChecks) {
        console.error(`  - ${check.id}: ${check.detail}`);
      }
      console.error(
        '\nFix the regression, or if an intentional trade-off was approved, update scripts/perf/baseline.json ("pnpm perf:update").',
      );
    }
    process.exit(1);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
