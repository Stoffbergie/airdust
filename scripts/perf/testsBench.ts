// @effect-diagnostics nodeBuiltinImport:off globalDate:off -- Runs JS and Rust test suites and enforces execution speed and pass invariants.
import * as NodeChildProcess from "node:child_process";
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";

import { roundMetric, type MetricCheck, type MetricSample, type SuiteOutput } from "./types.ts";

interface VitestAssertionResult {
  readonly fullName: string;
  readonly status: string;
  readonly duration?: number;
}

interface VitestFileResult {
  readonly name: string;
  readonly status: string;
  readonly startTime: number;
  readonly endTime: number;
  readonly assertionResults: ReadonlyArray<VitestAssertionResult>;
}

interface VitestJsonReport {
  readonly success: boolean;
  readonly numTotalTestSuites: number;
  readonly numPassedTests: number;
  readonly numFailedTests: number;
  readonly numTotalTests: number;
  readonly testResults: ReadonlyArray<VitestFileResult>;
}

/** Runs both the Vitest and Rust test suites, capturing wall time and slowest-file budgets. */
export function runTestsSuite(repoRoot: string): SuiteOutput {
  const startedAt = performance.now();
  const reportFile = NodePath.join(
    NodeOs.tmpdir(),
    `teamdust-perf-tests-${process.pid}-${Date.now()}.json`,
  );

  const jsStarted = performance.now();
  const jsResult = NodeChildProcess.spawnSync(
    "pnpm",
    ["exec", "vp", "test", "run", "--reporter=json", `--outputFile=${reportFile}`],
    {
      cwd: repoRoot,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  const jsWallMs = performance.now() - jsStarted;

  let jsPassed = false;
  let jsDetail = "Vitest did not produce a JSON report";
  let slowestFileMs = 0;
  let slowestTestMs = 0;
  let slowestFileLabel = "n/a";
  let slowestTestLabel = "n/a";

  try {
    if (NodeFs.existsSync(reportFile)) {
      const report = JSON.parse(NodeFs.readFileSync(reportFile, "utf8")) as VitestJsonReport;
      const files = report.testResults
        .map((file) => ({
          relative: NodePath.relative(repoRoot, file.name),
          durationMs: Math.max(0, file.endTime - file.startTime),
          tests: file.assertionResults,
        }))
        .sort((left, right) => right.durationMs - left.durationMs);

      const slowestFile = files[0];
      if (slowestFile !== undefined) {
        slowestFileMs = slowestFile.durationMs;
        slowestFileLabel = slowestFile.relative;
      }

      for (const file of files) {
        for (const testCase of file.tests) {
          const duration = testCase.duration ?? 0;
          if (duration > slowestTestMs) {
            slowestTestMs = duration;
            slowestTestLabel = `${file.relative} :: ${testCase.fullName}`;
          }
        }
      }

      jsPassed = jsResult.status === 0 && report.success && report.numFailedTests === 0;
      const topThree = files
        .slice(0, 3)
        .map((file) => `${NodePath.basename(file.relative)} (${file.durationMs.toFixed(0)}ms)`)
        .join(", ");
      jsDetail = `${report.numPassedTests}/${report.numTotalTests} passed across ${files.length} files; slowest: ${topThree}`;
    } else if (jsResult.stderr.trim().length > 0) {
      jsDetail = jsResult.stderr.trim().slice(-240);
    }
  } finally {
    NodeFs.rmSync(reportFile, { force: true });
  }

  const rustStarted = performance.now();
  const rustResult = NodeChildProcess.spawnSync(
    "cargo",
    ["test", "--locked", "--manifest-path", "apps/mcp-pipe/Cargo.toml"],
    {
      cwd: repoRoot,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  const rustWallMs = performance.now() - rustStarted;
  const rustPassed = rustResult.status === 0;
  const rustMatch = /test result: ok\. (\d+) passed; (\d+) failed/.exec(rustResult.stdout);
  const rustDetail = rustPassed
    ? `${rustMatch?.[1] ?? "?"} passed, ${rustMatch?.[2] ?? "0"} failed in ${(rustWallMs / 1000).toFixed(2)}s`
    : (rustResult.stderr.trim() || rustResult.stdout.trim()).slice(-240);

  const samples: ReadonlyArray<MetricSample> = [
    {
      id: "tests.jsSuiteMs",
      group: "tests",
      value: roundMetric(jsWallMs, "ms"),
      unit: "ms",
      detail: jsDetail,
    },
    {
      id: "tests.jsSlowestFileMs",
      group: "tests",
      value: roundMetric(slowestFileMs, "ms"),
      unit: "ms",
      detail: slowestFileLabel,
    },
    {
      id: "tests.jsSlowestTestMs",
      group: "tests",
      value: roundMetric(slowestTestMs, "ms"),
      unit: "ms",
      detail: slowestTestLabel,
    },
    {
      id: "tests.rustSuiteMs",
      group: "tests",
      value: roundMetric(rustWallMs, "ms"),
      unit: "ms",
      detail: rustDetail,
    },
  ];

  const checks: ReadonlyArray<MetricCheck> = [
    {
      id: "tests.jsAllPassed",
      group: "tests",
      passed: jsPassed,
      detail: jsDetail,
    },
    {
      id: "tests.rustAllPassed",
      group: "tests",
      passed: rustPassed,
      detail: rustDetail,
    },
  ];

  return {
    samples,
    checks,
    durationMs: performance.now() - startedAt,
  };
}
