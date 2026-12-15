export type MetricUnit = "ms" | "KB" | "count";

export type SuiteName = "tests" | "bundles" | "store" | "nav";

export interface MetricSample {
  readonly id: string;
  readonly group: SuiteName;
  readonly value: number;
  readonly unit: MetricUnit;
  readonly detail?: string;
}

export interface MetricCheck {
  readonly id: string;
  readonly group: SuiteName | "quality";
  readonly passed: boolean;
  readonly detail: string;
}

export interface BudgetEntry {
  readonly baseline: number;
  readonly max: number;
  readonly unit: MetricUnit;
  readonly description: string;
}

export interface BaselineFile {
  readonly updatedAt: string;
  readonly metrics: Record<string, BudgetEntry>;
}

export interface SuiteOutput {
  readonly samples: ReadonlyArray<MetricSample>;
  readonly checks: ReadonlyArray<MetricCheck>;
  readonly durationMs: number;
}

export function median(values: ReadonlyArray<number>): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] ?? 0;
  return ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

export function percentile(values: ReadonlyArray<number>, ratio: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.max(0, Math.min(sorted.length - 1, Math.floor(sorted.length * ratio)));
  return sorted[index] ?? 0;
}

export function roundMetric(value: number, unit: MetricUnit): number {
  if (unit === "count") return Math.round(value);
  if (unit === "KB") return Math.round(value * 10) / 10;
  return Math.round(value * 100) / 100;
}

export function formatMetric(value: number, unit: MetricUnit): string {
  if (unit === "count") return String(Math.round(value));
  if (unit === "KB") return `${value.toFixed(1)} KB`;
  return `${value.toFixed(value >= 10 ? 1 : 2)} ms`;
}
