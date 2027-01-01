// @effect-diagnostics nodeBuiltinImport:off
import * as NodeTimersPromises from "node:timers/promises";

import type { CallEvent, CallPictureLayer, ShowPictureInput } from "@airdust/contracts";

import { asRecord, asRecords } from "../../../formats/jsonValue.ts";
import { describeCameraSize, describeOwnPicture } from "./callBodies.ts";
import type { CallMember } from "./callPeople.ts";
import { keepTrying } from "./keepTrying.ts";

const MOST_TRIES = 4;
const AGAIN_AFTER_MS = 1000;
/** Teams counts frames in hundredths, and bits in packets of this many. */
const FRAME_UNITS = 100;
const BITS_PER_UNIT = 1200;

type Kind = ShowPictureInput["kind"];

/** Where the own pictures are told. `isStop` is for what only ends one. */
export interface OwnPictureOutlet {
  readonly post: (link: string, body: Record<string, unknown>, isStop: boolean) => Promise<unknown>;
  /** Throws when Airdust may no longer send as this account. */
  readonly requireAllowed: () => void;
}

/** Teams writes the wishes for one size as `max-fs=920;max-br=208`, or as an object. */
function readSettings(value: unknown): Record<string, unknown> {
  if (typeof value !== "string") return asRecord(value);
  return Object.fromEntries(value.split(";").map((pair) => pair.trim().split("=")));
}

function readLayer(value: unknown): CallPictureLayer {
  const settings = readSettings(value);
  const read = (name: string, unit = 1) => {
    const amount = Number(settings[name]) * unit;
    return amount > 0 ? amount : undefined;
  };
  return {
    rid: settings["rid"] === undefined ? undefined : String(settings["rid"]),
    blocks: read("max-fs"),
    blocksPerSecond: read("max-mbps"),
    framesPerSecond: read("max-fps", 1 / FRAME_UNITS),
    bitsPerSecond: read("max-br", BITS_PER_UNIT),
  };
}

function listLayers(info: Record<string, unknown>): Array<CallPictureLayer> {
  const wishes = info["fmtParamsList"] ?? info["fmtParams"] ?? [];
  return (Array.isArray(wishes) ? wishes : [wishes]).map(readLayer);
}

/** What this side shows of itself, and how large Teams wants it. */
export class OwnPictures {
  private readonly outlet: OwnPictureOutlet;
  private readonly shown = new Set<Kind>();
  /** Those that Teams took, of which it only wants to hear a new size. */
  private readonly taken = new Set<Kind>();
  private readonly latestChange = new Map<Kind, number>();
  private readonly latestWish = new Map<Kind, number>();
  /** The join itself was the first. */
  private changes = 1;

  constructor(outlet: OwnPictureOutlet) {
    this.outlet = outlet;
  }

  /**
   * Starts or stops a picture. Teams refuses that while it moves the call, so it is tried again. A
   * stop goes on trying for as long as the call lasts, or the others keep seeing a tile.
   */
  async show({ kind, isOn, size }: ShowPictureInput): Promise<void> {
    if (isOn) this.outlet.requireAllowed();
    else if (!this.shown.has(kind)) return;
    this.changes += 1;
    const change = this.changes;
    this.latestChange.set(kind, change);
    if (isOn) await this.start(kind, change, size);
    else await this.stop(kind, change);
  }

  close(): void {
    this.latestChange.clear();
  }

  private async tell(kind: Kind, isOn: boolean, change: number): Promise<boolean> {
    const body = describeOwnPicture(kind, isOn, change);
    return this.outlet.post("updateMediaDescriptions", body, !isOn).then(
      () => true,
      () => false,
    );
  }

  private async start(kind: Kind, change: number, size: ShowPictureInput["size"]): Promise<void> {
    this.shown.add(kind);
    const isLatest = () => this.latestChange.get(kind) === change;
    let isTaken = this.taken.has(kind) || (await this.tell(kind, true, change));
    for (let tries = 1; !isTaken && isLatest(); tries += 1) {
      this.outlet.requireAllowed();
      if (tries === MOST_TRIES) throw new Error("Teams did not take it");
      await NodeTimersPromises.setTimeout(AGAIN_AFTER_MS);
      isTaken = isLatest() && (await this.tell(kind, true, change));
    }
    if (!isLatest()) return;
    this.taken.add(kind);
    if (size === undefined) return;
    const limits = describeCameraSize(size.width, size.height, change);
    await this.outlet.post("applyChannelParameters", limits, false).catch(() => undefined);
  }

  private async stop(kind: Kind, change: number): Promise<void> {
    this.shown.delete(kind);
    this.taken.delete(kind);
    const isSettled = async () =>
      this.latestChange.get(kind) !== change || (await this.tell(kind, false, change));
    if (!(await isSettled())) void keepTrying(isSettled);
  }

  /** Reads which sizes Teams wants of which picture, unless it already said something newer. */
  readLimits(body: Record<string, unknown>, self: CallMember | undefined): CallEvent | undefined {
    const control = asRecord(body["controlVideoStreaming"] ?? body);
    const [info = asRecord(control["controlInfo"])] = asRecords(control["controlInfo"]);
    const layers = listLayers(info);
    const isOfScreen = self?.screenId !== undefined && info["sourceId"] === self.screenId;
    const isScreen = isOfScreen || !this.shown.has("camera");
    const picture = isScreen ? "screen" : "camera";
    const wish = Number(control["sequenceNumber"] ?? 0);
    if (layers.length === 0 || wish < (this.latestWish.get(picture) ?? 0)) return undefined;
    this.latestWish.set(picture, wish);
    return { kind: "limits", picture, layers };
  }
}
