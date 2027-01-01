// @effect-diagnostics nodeBuiltinImport:off
import * as NodeTimersPromises from "node:timers/promises";

import type { CallPicture, CallPictureKind, WantedPicture } from "@airdust/contracts";

import { isTeamsApiError } from "../teamsHttp.ts";
import { describePictureRequest, OWN_PICTURE_MIDS, type PictureLimits } from "./callBodies.ts";
import type { CallMembers } from "./callPeople.ts";
import { readTeamsLines, type TeamsLine } from "./fromTeamsSdp.ts";
import { keepTrying } from "./keepTrying.ts";

/** How large a camera is asked for, up to which width it is drawn, and what that is in blocks. */
const CAMERA_SIZES: ReadonlyArray<{ readonly upTo: number; readonly limits: PictureLimits }> = [
  { upTo: 853, limits: { "max-fs": 920, "max-mbps": 27_600, "max-fps": 3000 } },
  { upTo: 1706, limits: { "max-fs": 3600, "max-mbps": 108_000, "max-fps": 3000 } },
  { upTo: Infinity, limits: { "max-fs": 8160, "max-mbps": 244_800, "max-fps": 3000 } },
];
const SCREEN_LIMITS: PictureLimits = { "max-fs": 8160, "max-mbps": 135_000, "max-fps": 1500 };
/** A tile has to shrink this far below a size before a smaller picture is asked for. */
const SHRUNK = 0.85;

/** Whose picture it is. */
interface Shown {
  readonly personId: string;
  readonly kind: CallPictureKind;
}

/** A line that carries pictures to this side, and what has to come in over it. */
interface PictureLine extends TeamsLine {
  readonly shown?: Shown | undefined;
  readonly sourceId?: number | undefined;
  readonly limits?: PictureLimits | undefined;
}

type Request = ReturnType<typeof describePictureRequest>;

/** What Teams was last asked for over a line. */
type Asked = Pick<PictureLine, "sourceId" | "limits"> & { isTaken: boolean };

/** Where requests and news go. `isStop` is for a request that only ends a picture. */
export interface PictureOutlet {
  readonly post: (request: Request, isStop: boolean) => Promise<unknown>;
  readonly onChange: (pictures: Array<CallPicture>) => void;
}

function pickLimits({ kind, width }: WantedPicture, line: PictureLine): PictureLimits {
  if (kind === "screen") return SCREEN_LIMITS;
  const index = CAMERA_SIZES.findIndex(({ upTo }) => width <= upTo);
  const isHardlySmaller =
    CAMERA_SIZES[index + 1]?.limits === line.limits &&
    width > (CAMERA_SIZES[index]?.upTo ?? 0) * SHRUNK;
  const size = CAMERA_SIZES[isHardlySmaller ? index + 1 : index];
  return size?.limits ?? SCREEN_LIMITS;
}

/** Waits as long as Teams asks to. A request it cannot read is never sent again. */
async function isRefusedForGood(error: unknown): Promise<boolean> {
  if (!isTeamsApiError(error)) return false;
  if (error.retryAfterMs !== undefined) {
    await NodeTimersPromises.setTimeout(error.retryAfterMs, undefined, { ref: false });
  }
  return error.status === 400;
}

function isSame(shown: Shown | undefined, wanted: WantedPicture): boolean {
  return shown?.personId === wanted.personId && shown.kind === wanted.kind;
}

function findSource({ personId, kind }: WantedPicture, members: CallMembers): number | undefined {
  const member = members.get(personId);
  return kind === "screen" ? member?.screenId : member?.cameraId;
}

function takeFirst(waiting: Array<WantedPicture>, line: PictureLine): WantedPicture | undefined {
  const index = waiting.findIndex(({ kind }) => kind === line.kind);
  return index === -1 ? undefined : waiting.splice(index, 1)[0];
}

function emptyLine({ mid, kind, streamId, isSending }: PictureLine): PictureLine {
  return { mid, kind, streamId, isSending };
}

function fillLine(line: PictureLine, wanted: WantedPicture, members: CallMembers): PictureLine {
  const { personId, kind } = wanted;
  return {
    ...line,
    shown: { personId, kind },
    sourceId: findSource(wanted, members),
    limits: pickLimits(wanted, line),
  };
}

/**
 * Which picture of the others comes in over which line. Teams only sends what is asked for here, at
 * the size it is drawn, and a picture stays on its line for as long as it is on screen. Teams goes
 * on with what it has until it takes a request, so one that fails is sent again.
 */
export class CallPictures {
  private readonly outlet: PictureOutlet;
  private lines: ReadonlyArray<PictureLine> = [];
  private wanted: ReadonlyArray<WantedPicture> = [];
  private members: CallMembers = new Map();
  private readonly asked = new Map<string, Asked>();
  /** What Teams said it sends over each line. */
  private readonly sources = new Map<string, number | undefined>();
  private requestCount = 0;
  private told = "[]";

  constructor(outlet: PictureOutlet) {
    this.outlet = outlet;
  }

  /**
   * Takes the lines of a new or changed connection. What was on a line stays on it, and is asked
   * for again, since another server knows nothing of what was asked before.
   */
  takeLines(teamsSdp: string): void {
    const before = new Map(this.lines.map(({ mid, shown }) => [mid, shown]));
    this.lines = readTeamsLines(teamsSdp)
      .filter(
        ({ kind, mid, isSending }) =>
          isSending &&
          (kind === "screen" || (kind === "camera" && mid !== OWN_PICTURE_MIDS.camera)),
      )
      .map((line) => ({ ...line, shown: before.get(line.mid) }));
    for (const [mid, { sourceId, isTaken }] of this.asked) {
      const isStopping = sourceId === undefined && !isTaken;
      if (!isStopping) this.asked.delete(mid);
    }
    this.update();
  }

  /** Has Teams send the pictures that are on screen, and nothing else. */
  watch(wanted: ReadonlyArray<WantedPicture>): void {
    this.wanted = wanted;
    this.update();
  }

  /** Follows who is in the call, and which pictures they have. */
  follow(members: CallMembers): void {
    this.members = members;
    this.update();
  }

  close(): void {
    this.asked.clear();
  }

  /** Gives every wanted picture a line, and asks Teams for what changed. */
  private update(): void {
    const { wanted, members } = this;
    const open = wanted.filter((picture) => findSource(picture, members) !== undefined);
    const kept = this.lines.map((line) => open.find((picture) => isSame(line.shown, picture)));
    const waiting = open.filter((picture) => !kept.includes(picture));
    this.lines = this.lines.map((line, index) => {
      const next = kept[index] ?? takeFirst(waiting, line);
      return next === undefined ? emptyLine(line) : fillLine(line, next, members);
    });
    for (const line of this.lines) {
      const { sourceId, limits } = this.asked.get(line.mid) ?? {};
      if (line.sourceId !== sourceId || line.limits !== limits) void this.ask(line);
    }
    this.tell();
  }

  private async ask(line: PictureLine): Promise<void> {
    const { mid, sourceId, limits } = line;
    const asked: Asked = { sourceId, limits, isTaken: false };
    this.asked.set(mid, asked);
    if (this.sources.get(mid) !== sourceId) this.sources.delete(mid);
    const isOver = () => this.asked.get(mid) !== asked;
    const isSettled = async () => {
      if (isOver()) return true;
      this.requestCount += 1;
      const request = describePictureRequest(line, this.requestCount);
      const error = await this.outlet.post(request, sourceId === undefined).then(
        () => undefined,
        (reason: unknown) => reason ?? new Error("Teams did not take the request"),
      );
      if (isOver()) return true;
      const isTaken = error === undefined;
      asked.isTaken = isTaken;
      if (isTaken) this.sources.set(mid, sourceId);
      this.tell();
      return isTaken || (await isRefusedForGood(error));
    };
    if (!(await isSettled())) await keepTrying(isSettled);
  }

  /** Tells the window what comes in, whenever that changed. */
  private tell(): void {
    const pictures = this.lines.flatMap(({ mid, shown, sourceId }) =>
      shown === undefined ? [] : [{ ...shown, mid, isSent: this.sources.get(mid) === sourceId }],
    );
    const news = JSON.stringify(pictures);
    if (news === this.told) return;
    this.told = news;
    this.outlet.onChange(pictures);
  }
}
