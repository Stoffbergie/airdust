import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { BusyTimesView } from "@airdust/contracts";

import { addDays, parseDateKey } from "../calendarDates.ts";
import { atMinute } from "./formTimes.ts";

const DAYS_ASKED = 21;
const MAX_ASKED = 20;
const MAX_SPAN_WINDOWS = 12;

/** Date keys covering every 21-day window across startKey..endKey plus the good-times range. */
export function listBusyDateKeys(
  startKey: string,
  endKey: string,
  goodFromKey: string,
): ReadonlyArray<string> {
  const keys = [startKey, endKey, goodFromKey, addDays(goodFromKey, 14)];
  let cursor = addDays(startKey, DAYS_ASKED);
  for (let step = 0; cursor < endKey && step < MAX_SPAN_WINDOWS; step += 1) {
    keys.push(cursor);
    cursor = addDays(cursor, DAYS_ASKED);
  }
  return keys;
}

type Answers = ReadonlyMap<string, BusyTimesView>;
type StoredAnswers = ReadonlyMap<
  string,
  { readonly view: BusyTimesView; readonly revision: number }
>;

function useOnlineCount(): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    const retry = () => setCount((value) => value + 1);
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, []);
  return count;
}

function toAnswerEntries(
  prefix: string,
  emails: ReadonlyArray<string>,
  found: ReadonlyArray<BusyTimesView>,
  revision: number,
): ReadonlyArray<readonly [string, { readonly view: BusyTimesView; readonly revision: number }]> {
  const byEmail = new Map(found.map((view) => [view.email.toLowerCase(), view]));
  return emails.map((email) => [
    `${prefix} ${email.toLowerCase()}`,
    {
      view: byEmail.get(email.toLowerCase()) ?? { email, isKnown: false, busy: [] },
      revision,
    },
  ]);
}

function listMondays(dateKeys: ReadonlyArray<string>): ReadonlyArray<string> {
  const sorted = [...new Set(dateKeys)].toSorted();
  const mondays: Array<string> = [];
  for (const dateKey of sorted) {
    const last = mondays.at(-1);
    if (last !== undefined && dateKey < addDays(last, DAYS_ASKED)) continue;
    mondays.push(addDays(dateKey, -((parseDateKey(dateKey).weekday + 6) % 7)));
  }
  return mondays;
}

function mergeEmailAnswers(
  email: string,
  mondays: ReadonlyArray<string>,
  state: {
    readonly teamsAccountId: string | undefined;
    readonly answers: StoredAnswers;
    readonly failed: ReadonlyMap<string, number>;
    readonly epoch: number;
  },
): BusyTimesView | undefined {
  const lower = email.toLowerCase();
  const parts: Array<BusyTimesView> = [];
  for (const monday of mondays) {
    const key = `${state.teamsAccountId ?? ""} ${monday} ${lower}`;
    const answer = state.answers.get(key)?.view;
    if (answer !== undefined) {
      parts.push(answer);
      continue;
    }
    if (state.failed.get(key) !== state.epoch) return undefined;
    parts.push({ email, isKnown: false, busy: [] });
  }
  return {
    email,
    isKnown: parts.every((part) => part.isKnown),
    busy: parts.flatMap((part) => part.busy),
  };
}

function findNextBatch(
  mondays: ReadonlyArray<string>,
  state: {
    readonly teamsAccountId: string | undefined;
    readonly emails: ReadonlyArray<string>;
    readonly answers: StoredAnswers;
    readonly failed: ReadonlyMap<string, number>;
    readonly revision: number;
    readonly epoch: number;
  },
) {
  return mondays
    .map((monday) => {
      const prefix = `${state.teamsAccountId ?? ""} ${monday}`;
      const toKey = (email: string) => `${prefix} ${email.toLowerCase()}`;
      const missing = state.emails
        .filter(
          (email) =>
            state.answers.get(toKey(email))?.revision !== state.revision &&
            state.failed.get(toKey(email)) !== state.epoch,
        )
        .slice(0, MAX_ASKED);
      return { monday, prefix, asked: missing.join(" ") };
    })
    .find(({ asked }) => asked !== "");
}

/**
 * Asks Teams when people and rooms are busy, covering every date window needed. Successful answers
 * stay visible while newer revisions refresh; failed requests retry once online or revision moves.
 */
export function useBusyTimes(options: {
  readonly teamsAccountId: string | undefined;
  readonly emails: ReadonlyArray<string>;
  readonly dateKeys: ReadonlyArray<string>;
  readonly useUtc: boolean;
  readonly revision?: number | undefined;
}): Answers {
  const { teamsAccountId, dateKeys, useUtc, revision = 0 } = options;
  const [answers, setAnswers] = useState<StoredAnswers>(new Map());
  const [failed, setFailed] = useState<ReadonlyMap<string, number>>(new Map());
  const epoch = revision * 1000 + useOnlineCount();
  const mondays = listMondays(dateKeys);
  const nextBatch = findNextBatch(mondays, {
    teamsAccountId,
    emails: options.emails,
    answers,
    failed,
    revision,
    epoch,
  });

  const asked = nextBatch?.asked ?? "";
  const monday = nextBatch?.monday ?? "";
  const prefix = nextBatch?.prefix ?? "";

  useEffect(() => {
    if (asked === "") return;
    let isCurrent = true;
    const emails = asked.split(" ");
    const question = {
      teamsAccountId: teamsAccountId ?? "",
      emails,
      fromMs: atMinute(monday, 0, useUtc),
      toMs: atMinute(addDays(monday, DAYS_ASKED), 0, useUtc),
    };
    void callDaemonRpc<ReadonlyArray<BusyTimesView>>("meetings.listBusyTimes", question)
      .then((found) => {
        if (isCurrent) {
          setAnswers(
            (known) => new Map([...known, ...toAnswerEntries(prefix, emails, found, revision)]),
          );
        }
      })
      .catch(() => {
        if (!isCurrent) return;
        const entries = emails.map((email) => [`${prefix} ${email.toLowerCase()}`, epoch] as const);
        setFailed((known) => new Map([...known, ...entries]));
      });
    return () => {
      isCurrent = false;
    };
  }, [asked, prefix, teamsAccountId, monday, useUtc, epoch, revision]);

  return new Map(
    options.emails.flatMap((email) => {
      const merged = mergeEmailAnswers(email, mondays, { teamsAccountId, answers, failed, epoch });
      return merged === undefined ? [] : [[email.toLowerCase(), merged] as const];
    }),
  );
}
