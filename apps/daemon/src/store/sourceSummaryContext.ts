import type {
  AccountSummary,
  ConfiguredSourceId,
  SourceConfigMap,
  SystemPermissionsState,
} from "@airdust/contracts";

/** Context used to project real source status summaries for onboarding and Settings. */
export interface SourceSummaryContext {
  readonly configs: SourceConfigMap;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly mode: "live" | "local-fixtures";
  readonly permissions: SystemPermissionsState;
  readonly calendarStatus?: "unknown" | "granted" | "denied" | "not_asked" | undefined;
  readonly failingSources: ReadonlyArray<ConfiguredSourceId>;
  readonly liveNoteFolders: number;
  readonly liveReminderLists: number;
}

/** Counts how many of these are turned on. */
export function countEnabled(flags: ReadonlyArray<boolean>): number {
  return flags.filter(Boolean).length;
}

/** Writes a number with its noun, such as "2 channels". */
export function plural(n: number, singular: string): string {
  return `${String(n)} ${n === 1 ? singular : `${singular}s`}`;
}
