import type { CallPersonView } from "@airdust/contracts";

import { fitTiles, type Size } from "../../lib/calls/fitTiles.ts";
import type { LiveCall } from "../../lib/calls/liveCall.ts";
import { useElementSize } from "../../lib/calls/useElementSize.ts";
import { usePickedCameras } from "../../lib/calls/usePickedCameras.ts";
import { useSpeakers } from "../../lib/calls/useSpeakers.ts";
import { useWatchedPictures } from "../../lib/calls/useWatchedPictures.ts";
import { CallTile } from "./CallTile.tsx";
import { StreamPicture } from "./StreamPicture.tsx";

const MOST_SHOWN = 24;
/** Tiles without any camera in the call are all the same, and as large as they need to be. */
const PLAIN_TILE: Size = { width: 240, height: 212 };
/** Next to a shared screen the people take little room. */
const SMALL_TILE: Size = { width: 176, height: 99 };

/** What the line below the tile of someone who is alone takes up. */
const ALONE_LINE_HEIGHT = 40;

function isInCall({ status }: LiveCall): boolean {
  return status !== "joining" && status !== "waiting";
}

/** Everyone else. Their pictures only come in once this side is in, and not with sound only. */
function listOthers(call: LiveCall): ReadonlyArray<CallPersonView> {
  const others = call.people.filter(({ isSelf }) => !isSelf);
  if (isInCall(call) && call.request.isSoundOnly !== true) return others;
  return others.map((person) => ({ ...person, hasCamera: false, isSharing: false }));
}

function nameSharer({ isOtherDevice, name }: CallPersonView): string {
  return isOtherDevice ? "Your other device" : name;
}

function describeSoundOnly({ people }: LiveCall): string {
  const sharer = people.find(({ isSelf, isSharing }) => isSharing && !isSelf);
  if (sharer === undefined) return "This call has sound only";
  return `${nameSharer(sharer)} is sharing a screen, but this call has sound only`;
}

function describeStage(call: LiveCall, hasOthers: boolean): string | undefined {
  if (call.status === "joining") return "Joining…";
  if (call.status === "waiting") return "Waiting for someone to let you in";
  if (!hasOthers) return "Nobody else is here yet";
  return call.request.isSoundOnly === true ? describeSoundOnly(call) : undefined;
}

/** The own tile. It follows the buttons at once, without waiting for Teams. */
function findSelf(call: LiveCall) {
  const { people, camera, isMicrophoneOn } = call;
  const self = people.find(({ isSelf }) => isSelf);
  if (self === undefined || !isInCall(call)) return undefined;
  return { ...self, isMuted: !isMicrophoneOn, hasCamera: camera.stream !== undefined };
}

function pickTileSize(people: ReadonlyArray<CallPersonView>, isShared: boolean, room: Size): Size {
  if (isShared) return SMALL_TILE;
  if (!people.some(({ hasCamera }) => hasCamera)) return PLAIN_TILE;
  const width = fitTiles(people.length, room);
  return { width, height: Math.floor((width * 9) / 16) };
}

/** Everyone else in the call, with their cameras and the screen that one of them shares. */
export function CallStage({ call }: { readonly call: LiveCall }) {
  const [stageRef, room] = useElementSize();
  const others = listOthers(call);
  const speakerIds = useSpeakers(others);
  const note = describeStage(call, others.length > 0);
  const withCamera = others.filter(({ hasCamera }) => hasCamera);
  const cameras = usePickedCameras(withCamera, speakerIds);
  const inOrder = [...new Set([...cameras, ...withCamera, ...others])];
  const picked = new Set(inOrder.slice(0, MOST_SHOWN));
  const shown = others.filter((person) => picked.has(person));
  const self = findSelf(call);
  const people = [...(self === undefined ? [] : [self]), ...(isInCall(call) ? shown : [])];
  const sharer = others.find(({ isSharing }) => isSharing);
  const height = others.length === 0 ? room.height - ALONE_LINE_HEIGHT : room.height;
  const tile = pickTileSize(people, sharer !== undefined, { ...room, height });
  useWatchedPictures([
    ...(sharer === undefined
      ? []
      : [{ personId: sharer.id, kind: "screen" as const, width: room.width }]),
    ...cameras.map(({ id }) => ({ personId: id, kind: "camera" as const, width: tile.width })),
  ]);
  const findStream = (personId: string, kind: "camera" | "screen") =>
    call.pictures.find((shown) => shown.personId === personId && shown.kind === kind)?.stream;
  const screen = sharer === undefined ? undefined : findStream(sharer.id, "screen");
  return (
    <div
      ref={stageRef}
      className="relative flex min-h-0 flex-1 flex-col items-center justify-center-safe gap-3 overflow-y-auto px-8 py-6"
    >
      {self === undefined && call.camera.stream !== undefined && (
        <StreamPicture
          stream={call.camera.stream}
          label="Your camera"
          className="absolute right-6 bottom-3 z-10 h-[108px] w-[192px] -scale-x-100 rounded-[14px] bg-soft object-cover"
        />
      )}
      {sharer !== undefined && (
        <div className="flex min-h-0 w-full flex-1 items-center justify-center">
          {screen === undefined ? (
            <p className="text-[15px] text-ink-muted">{nameSharer(sharer)} is sharing a screen</p>
          ) : (
            <StreamPicture
              stream={screen}
              label={`Screen of ${sharer.name}`}
              className="h-full w-full object-contain"
            />
          )}
        </div>
      )}
      {people.length > 0 && (
        <ul
          className={`flex shrink-0 flex-wrap items-center justify-center gap-3 ${
            sharer === undefined ? "" : "max-h-2/5 overflow-y-auto"
          }`}
        >
          {people.map((person) => (
            <CallTile
              key={person.id}
              person={person}
              isSpeaking={speakerIds.has(person.id)}
              stream={person.isSelf ? call.camera.stream : findStream(person.id, "camera")}
              width={tile.width}
              height={tile.height}
            />
          ))}
          {others.length > MOST_SHOWN && (
            <li className="px-4 text-[14px] text-ink-muted">
              and {others.length - MOST_SHOWN} more
            </li>
          )}
        </ul>
      )}
      {note !== undefined && <p className="text-[15px] text-ink-muted">{note}</p>}
    </div>
  );
}
