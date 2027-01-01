// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeOS from "node:os";

import * as Schema from "effect/Schema";

import {
  FeedbackTrace,
  type SourceKind,
  type TraceRow,
  TraceStep,
  TraceWindow,
} from "@airdust/contracts";

import { APP_BUILD } from "../../appBuild.ts";
import { sqlAll } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { queryInboxItems } from "../inbox/store/InboxQueries.ts";
import { type KeptStep, listKeptSteps } from "./traceRecorder.ts";

const MAX_ROWS = 60;
const MAX_STEPS = 2000;
const CHIPS = { arm64: "arm64", x64: "x64" } as const;

const decodeWindow = Schema.decodeUnknownSync(TraceWindow);
const decodeWindowSteps = Schema.decodeUnknownSync(Schema.Array(TraceStep));
const decodeTrace = Schema.decodeUnknownSync(FeedbackTrace);

interface AccountRow {
  readonly id: string;
  readonly source: SourceKind;
  readonly provider: string | null;
}

type CodeOf = (itemId: string) => string;

/** Makes up a code for every item, which means nothing outside the report it is made for. */
function createCodes(): CodeOf {
  const codeById = new Map<string, string>();
  const usedCodes = new Set<string>();
  return (itemId) => {
    const known = codeById.get(itemId);
    if (known !== undefined) return known;
    let code = "";
    do code = `#${NodeCrypto.randomBytes(2).toString("hex")}`;
    while (usedCodes.has(code));
    usedCodes.add(code);
    codeById.set(itemId, code);
    return code;
  };
}

function describeStep(step: KeptStep, codeOf: CodeOf): TraceStep {
  const { with: kept, lastAt: _lastAt, ...told } = step;
  if (kept.length === 0) return told;
  const words = kept.map(
    ([key, value]) => [key, "itemId" in value ? codeOf(value.itemId) : value.text] as const,
  );
  return { ...told, with: Object.fromEntries(words) };
}

function readSystem(): string {
  if (process.platform !== "darwin")
    return `Linux ${/^[0-9.]+/.exec(NodeOS.release())?.[0] ?? "0"}`;
  const args = ["-productVersion"];
  const version = NodeChildProcess.execFileSync("/usr/bin/sw_vers", args, { encoding: "utf8" });
  return `macOS ${version.trim()}`;
}

function describeInbox(
  store: StoreDb,
  options: {
    readonly nowMs: number;
    readonly accountIds: ReadonlyArray<string>;
    readonly codeOf: CodeOf;
  },
): Array<TraceRow> {
  const { nowMs, accountIds, codeOf } = options;
  const items = queryInboxItems(store.db, {
    accountIds,
    liveNowMs: nowMs,
    skipHiddenChats: true,
    skipRepeatedChats: true,
    limit: MAX_ROWS,
  });
  return items.map((item) => ({
    code: codeOf(item.id),
    kind: item.kind,
    source: item.source,
    account: accountIds.indexOf(item.accountId) + 1,
    unread: item.unread,
    flagged: item.flagged,
    age: Math.max(0, Math.round((nowMs - item.arrivedAt) / 60_000)),
    senderLetters: item.sender.length,
    titleLetters: item.title.length,
    textLetters: item.snippet.length,
  }));
}

/**
 * Puts together what a report says about what happened. The schema it goes through has no place for
 * a name, an address or a text, so nothing of that kind can be in it.
 */
export function buildTrace(
  ctx: {
    readonly store: StoreDb;
    readonly mode: "live" | "local-fixtures";
    readonly daemonVersion: string;
    readonly nowMs: () => number;
  },
  seen: { readonly window: unknown; readonly steps: unknown },
): FeedbackTrace {
  const codeOf = createCodes();
  const accounts = sqlAll<AccountRow>(
    ctx.store.db,
    `SELECT id, source, json_extract(meta_json, '$.mailProvider') AS provider FROM accounts WHERE enabled = 1 AND id NOT LIKE '%:detected' ORDER BY seq`,
  );
  const steps = [
    ...listKeptSteps().map((step) => describeStep(step, codeOf)),
    ...decodeWindowSteps(seen.steps),
  ]
    .toSorted((a, b) => a.at - b.at)
    .slice(-MAX_STEPS);
  const startedAt = steps[0]?.at ?? Date.now();
  const chip = process.arch === "arm64" || process.arch === "x64" ? CHIPS[process.arch] : "other";
  return decodeTrace({
    startedAt: new Date(startedAt).toISOString(),
    version: ctx.daemonVersion,
    build: APP_BUILD,
    mode: ctx.mode,
    system: readSystem(),
    chip,
    utcOffset: -new Date().getTimezoneOffset(),
    window: decodeWindow(seen.window),
    accounts: accounts
      .slice(0, MAX_ROWS)
      .map(({ source, provider }) => ({ source, isGmail: provider === "google" })),
    inbox: describeInbox(ctx.store, {
      nowMs: ctx.nowMs(),
      accountIds: accounts.map(({ id }) => id),
      codeOf,
    }),
    steps: steps.map((step) => ({ ...step, at: step.at - startedAt })),
  });
}
