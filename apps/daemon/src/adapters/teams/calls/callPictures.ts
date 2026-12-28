import type { CallPicture, WantedPicture } from "@airdust/contracts";

import { describePictureRequest, OWN_PICTURE_MIDS, type PictureLimits } from "./callBodies.ts";
import type { CallMembers } from "./callPeople.ts";
import { readTeamsLines, type TeamsLine } from "./fromTeamsSdp.ts";

/** How large a camera is asked for, up to which width it is drawn, and what that is in blocks. */
const CAMERA_SIZES: ReadonlyArray<{ readonly upTo: number; readonly limits: PictureLimits }> = [
  { upTo: 853, limits: { "max-fs": 920, "max-mbps": 27_600, "max-fps": 3000 } },
  { upTo: 1706, limits: { "max-fs": 3600, "max-mbps": 108_000, "max-fps": 3000 } },
  { upTo: Infinity, limits: { "max-fs": 8160, "max-mbps": 244_800, "max-fps": 3000 } },
];
const SCREEN_LIMITS: PictureLimits = { "max-fs": 8160, "max-mbps": 135_000, "max-fps": 1500 };
/** A tile has to shrink this far below a size before a smaller picture is asked for. */
const SHRUNK = 0.85;

/** A line that carries pictures to this side, and what was last asked for over it. */
interface PictureLine extends TeamsLine {
  readonly shown?: CallPicture | undefined;
  readonly sourceId?: number | undefined;
  readonly limits?: PictureLimits | undefined;
}

type Request = ReturnType<typeof describePictureRequest>;

function pickLimits({ kind, width }: WantedPicture, line: PictureLine): PictureLimits {
  if (kind === "screen") return SCREEN_LIMITS;
  const index = CAMERA_SIZES.findIndex(({ upTo }) => width <= upTo);
  const isHardlySmaller =
    CAMERA_SIZES[index + 1]?.limits === line.limits &&
    width > (CAMERA_SIZES[index]?.upTo ?? 0) * SHRUNK;
  const size = CAMERA_SIZES[isHardlySmaller ? index + 1 : index];
  return size?.limits ?? SCREEN_LIMITS;
}

function isSame(shown: CallPicture | undefined, wanted: WantedPicture): boolean {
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

function emptyLine({ mid, kind, streamId }: PictureLine): PictureLine {
  return { mid, kind, streamId };
}

function fillLine(line: PictureLine, wanted: WantedPicture, members: CallMembers): PictureLine {
  const { personId, kind } = wanted;
  return {
    ...line,
    shown: { personId, kind, mid: line.mid },
    sourceId: findSource(wanted, members),
    limits: pickLimits(wanted, line),
  };
}

/**
 * Which picture of the others comes in over which line. Teams only sends what is asked for here, at
 * the size it is drawn, and a picture stays on its line for as long as it is on screen.
 */
export class CallPictures {
  private lines: ReadonlyArray<PictureLine> = [];
  private requestCount = 0;

  /**
   * Takes the lines of a new or changed connection. What was on a line stays on it, and is asked
   * for again, since another server knows nothing of what was asked before.
   */
  takeLines(teamsSdp: string): void {
    const before = new Map(this.lines.map(({ mid, shown }) => [mid, shown]));
    this.lines = readTeamsLines(teamsSdp)
      .filter(
        ({ kind, mid }) =>
          kind === "screen" || (kind === "camera" && mid !== OWN_PICTURE_MIDS.camera),
      )
      .map((line) => ({ ...line, shown: before.get(line.mid) }));
  }

  list(): Array<CallPicture> {
    return this.lines.flatMap(({ shown }) => (shown === undefined ? [] : [shown]));
  }

  /** Gives every wanted picture a line, and says what to ask of Teams for that. */
  plan(wanted: ReadonlyArray<WantedPicture>, members: CallMembers): ReadonlyArray<Request> {
    const open = wanted.filter((picture) => findSource(picture, members) !== undefined);
    const before = this.lines;
    const kept = before.map((line) => open.find((picture) => isSame(line.shown, picture)));
    const waiting = open.filter((picture) => !kept.includes(picture));
    this.lines = before.map((line, index) => {
      const next = kept[index] ?? takeFirst(waiting, line);
      return next === undefined ? emptyLine(line) : fillLine(line, next, members);
    });
    return this.lines.flatMap((line, index) => {
      const old = before[index];
      if (line.sourceId === old?.sourceId && line.limits === old?.limits) return [];
      this.requestCount += 1;
      return [describePictureRequest(line, this.requestCount)];
    });
  }
}
