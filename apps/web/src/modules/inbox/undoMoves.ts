// @effect-diagnostics globalDate:off
import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { InboxBefore, InboxPutBackResult } from "@airdust/contracts";

import { endTold, tell } from "../../window/headerNotices.ts";
import { showFailure } from "../../window/notices.ts";
import { endRowNotice } from "../../window/rowNotices.ts";
import type { LeavingItem } from "./list/useInboxFeed.ts";

/** What comes this soon after the last thing that was done is undone together with it. */
const JOINS_WITHIN_MS = 3_000;
const KEPT_BUNCHES = 20;
const TOLD_MS = 8_000;
const NOTICE_ID = "undo-moves";

const WORDS = {
  "inbox.settle": "settled",
  "inbox.archive": "archived",
  "inbox.snooze": "snoozed",
  "inbox.delete": "deleted",
  "inbox.moveToFolder": "moved",
  "inbox.undo": "in New",
} as const;

interface InboxMoveMade {
  readonly id: string;
  /** Who or what it is, for when it cannot be undone. */
  readonly name: string;
  readonly method: keyof typeof WORDS;
  /** How the item was, or nothing when it did not move after all. */
  readonly before: Promise<InboxBefore | undefined>;
  /** Opens it again when it was open, unless something else was opened since. */
  readonly reopen?: LeavingItem["putBack"] | undefined;
  /** Its own row or its chat says what happened. */
  readonly isToldElsewhere?: boolean | undefined;
}

interface Bunch {
  readonly moves: ReadonlyArray<InboxMoveMade>;
  readonly lastAt: number;
}

let bunches: ReadonlyArray<Bunch> = [];
let lastUndo: Promise<void> = Promise.resolve();

const UNBROKEN_SPACE = "\u00a0";

/**
 * Says a bunch in words: "Archived" for one, "4 archived" or "3 archived, 1 settled" for more. Each
 * kind stays on one line.
 */
function describeBunch({ moves }: Bunch): string {
  const words = moves.map(({ method }) => WORDS[method]);
  const [first = ""] = words;
  if (words.length === 1) return `${first.charAt(0).toUpperCase()}${first.slice(1)}`;
  const kinds = [...new Set(words)];
  if (kinds.length > 2) return `${String(words.length)} moved`;
  return kinds
    .map((kind) => `${String(words.filter((word) => word === kind).length)} ${kind}`)
    .map((part) => part.replaceAll(" ", UNBROKEN_SPACE))
    .join(", ");
}

function forgetWhere(isForgotten: (move: InboxMoveMade) => boolean): void {
  bunches = bunches
    .map((bunch) => ({ ...bunch, moves: bunch.moves.filter((move) => !isForgotten(move)) }))
    .filter(({ moves }) => moves.length > 0);
}

/** Forgets how an item was, as it was brought back in another way. */
export function forgetMovesOf(id: string): void {
  forgetWhere((move) => move.id === id);
}

function tellLastBunch(refresh: () => Promise<void>): void {
  const bunch = bunches.at(-1);
  if (bunch === undefined || bunch.moves.every(({ isToldElsewhere }) => isToldElsewhere === true)) {
    endTold(NOTICE_ID);
    return;
  }
  tell(describeBunch(bunch), {
    id: NOTICE_ID,
    duration: TOLD_MS,
    isAboutList: true,
    action: { label: "Undo", onAction: () => undoLastMoves(refresh) },
  });
}

/** Remembers a move and says it in the header of the list, together with what came just before. */
export function noteMove(move: InboxMoveMade, refresh: () => Promise<void>): void {
  const now = Date.now();
  const last = bunches.at(-1);
  const isJoining = last !== undefined && now - last.lastAt <= JOINS_WITHIN_MS;
  const moves = isJoining ? [...last.moves, move] : [move];
  const earlier = isJoining ? bunches.slice(0, -1) : bunches;
  bunches = [...earlier, { moves, lastAt: now }].slice(-KEPT_BUNCHES);
  tellLastBunch(refresh);
  void move.before.then((before) => {
    if (before !== undefined || !bunches.some((bunch) => bunch.moves.includes(move))) return;
    const last = bunches.at(-1)?.moves ?? [];
    forgetWhere((other) => other === move);
    if (last.length === 1 && last[0] === move) endTold(NOTICE_ID);
    else if (last.includes(move)) tellLastBunch(refresh);
  });
}

/** Says what stays where it is. What came back is in the list again and needs no words. */
function tellProblems(problems: InboxPutBackResult["problems"], { moves }: Bunch): void {
  const [first] = problems;
  if (first === undefined) return;
  const name = moves.find(({ id }) => id === first.id)?.name ?? "";
  const what = problems.length === 1 ? name : `${String(problems.length)} did not come back`;
  tell(`${what}: ${first.reason}`, { duration: TOLD_MS });
}

async function putBack(bunch: Bunch, refresh: () => Promise<void>): Promise<void> {
  const lastFirst = await Promise.all(
    bunch.moves.toReversed().map(async (move) => ({ move, before: await move.before })),
  );
  const made = lastFirst.filter(({ before }) => before !== undefined);
  if (made.length === 0) return;
  try {
    const { problems } = await callDaemonRpc<InboxPutBackResult>("inbox.putBack", {
      moves: made.map(({ before }) => before),
    });
    await refresh();
    const stayed = new Set(problems.map(({ id }) => id));
    for (const { move } of made) {
      if (stayed.has(move.id)) continue;
      endRowNotice(move.id);
      move.reopen?.();
    }
    tellProblems(problems, bunch);
  } catch (err) {
    bunches = [...bunches, bunch];
    showFailure(err, "That could not be undone");
  }
}

/** Undoes what was done last in the list, with everything that was done in one go with it. */
export function undoLastMoves(refresh: () => Promise<void>): Promise<void> {
  const bunch = bunches.at(-1);
  if (bunch === undefined) return lastUndo;
  bunches = bunches.slice(0, -1);
  endTold(NOTICE_ID);
  lastUndo = lastUndo.then(() => putBack(bunch, refresh));
  return lastUndo;
}
