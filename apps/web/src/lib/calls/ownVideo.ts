import type { CallPictureKind, CallPictureLayer } from "@airdust/contracts";

import { openChosen } from "./openChosen.ts";

/** The side of the squares in which video is measured. */
const BLOCK = 16;
/** Steps that keep the sides of common pictures whole and even. */
const SCALES = [1, 1.5, 2, 3, 4, 6];
const SMALLEST_SCALE = 8;
const CAMERA = { width: 1280, height: 720, frameRate: 24 };

/** What is sent at most, whatever Teams asks for. */
const MOST: Record<CallPictureKind, { readonly bits: number; readonly frames: number }> = {
  camera: { bits: 1_500_000, frames: CAMERA.frameRate },
  screen: { bits: 2_000_000, frames: 15 },
};

/** Until Teams says who watches at which size, a camera is not made larger than 640 by 360. */
export const FIRST_LAYERS: Record<CallPictureKind, ReadonlyArray<CallPictureLayer>> = {
  camera: [
    { rid: "1", blocks: 240 },
    { rid: "2", blocks: 920 },
  ],
  screen: [{}],
};

/** Opens the camera, or the usual one when the chosen one is gone. */
export async function openCamera(deviceId: string | undefined): Promise<MediaStreamTrack> {
  const { width, height, frameRate } = CAMERA;
  const size = { width: { ideal: width }, height: { ideal: height } };
  const stream = await openChosen(deviceId, (chosen) => ({
    video: { ...size, frameRate: { ideal: frameRate, max: frameRate }, ...chosen },
  }));
  const [track] = stream.getVideoTracks();
  if (track === undefined) throw new Error("There is no camera");
  track.contentHint = "motion";
  return track;
}

/** Lets the person choose a screen or window to show, at a size that stays readable. */
export async function openScreen(): Promise<MediaStreamTrack> {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { width: { max: 1920 }, height: { max: 1080 }, frameRate: { max: MOST.screen.frames } },
  });
  const [track] = stream.getVideoTracks();
  if (track === undefined) throw new Error("There is no screen");
  track.contentHint = "detail";
  return track;
}

/** How much smaller a picture has to be to fit into so many blocks. */
function findScale({ width = 0, height = 0 }: MediaTrackSettings, blocks: number): number {
  const fits = (scale: number) =>
    Math.ceil(width / scale / BLOCK) * Math.ceil(height / scale / BLOCK) <= blocks;
  return SCALES.find(fits) ?? SMALLEST_SCALE;
}

function limitFrames(kind: CallPictureKind, layer: CallPictureLayer): number {
  const { blocks, blocksPerSecond, framesPerSecond } = layer;
  const byWork = blocks === undefined || !blocksPerSecond ? Infinity : blocksPerSecond / blocks;
  return Math.max(1, Math.min(MOST[kind].frames, framesPerSecond ?? Infinity, byWork));
}

/** Makes only the sizes of a picture that somebody watches, and none of them larger than asked. */
export async function limitPicture(
  sender: RTCRtpSender,
  kind: CallPictureKind,
  layers: ReadonlyArray<CallPictureLayer>,
): Promise<void> {
  if (sender.track === null) return;
  const settings = sender.track.getSettings();
  const parameters = sender.getParameters();
  const rids = parameters.encodings.map(({ rid }) => rid);
  parameters.degradationPreference = kind === "camera" ? "balanced" : "maintain-resolution";
  for (const [index, encoding] of parameters.encodings.entries()) {
    const layer = layers.find(({ rid }) => Math.max(0, rids.indexOf(rid)) === index);
    encoding.active = layer !== undefined;
    if (layer === undefined) continue;
    encoding.maxBitrate = Math.min(MOST[kind].bits, layer.bitsPerSecond ?? Infinity);
    encoding.maxFramerate = limitFrames(kind, layer);
    if (layer.blocks !== undefined) {
      encoding.scaleResolutionDownBy = findScale(settings, layer.blocks);
    }
  }
  await sender.setParameters(parameters);
}
