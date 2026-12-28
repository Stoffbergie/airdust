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

function describeQuiet(call: LiveCall, hasOthers: boolean): string | undefined {
  if (call.status === "joining") return "Joining…";
  if (call.status === "waiting") return "Waiting for someone to let you in";
  return hasOthers ? undefined : "Nobody else is here yet";
}

/** The own tile. It follows the buttons at once, without waiting for Teams. */
function findSelf({ people, isMicrophoneOn, status }: LiveCall) {
  const self = people.find(({ isSelf }) => isSelf);
  if (self === undefined || status === "joining" || status === "waiting") return undefined;
  return { ...self, isMuted: !isMicrophoneOn, hasCamera: false };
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
  const others = call.people.filter((person) => !person.isSelf);
  const speakerIds = useSpeakers(others);
  const quiet = describeQuiet(call, others.length > 0);
  const withCamera = others.filter(({ hasCamera }) => hasCamera);
  const cameras = usePickedCameras(withCamera, speakerIds);
  const shown = [...new Set([...cameras, ...withCamera, ...others])].slice(0, MOST_SHOWN);
  const self = findSelf(call);
  const people = self === undefined ? shown : [self, ...shown];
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
      className="flex min-h-0 flex-1 flex-col items-center justify-center-safe gap-3 overflow-y-auto px-8 py-6"
    >
      {sharer !== undefined && (
        <div className="flex min-h-0 w-full flex-1 items-center justify-center">
          {screen === undefined ? (
            <p className="text-[15px] text-ink-muted">
              {sharer.isOtherDevice ? "Your other device" : sharer.name} is sharing a screen
            </p>
          ) : (
            <StreamPicture
              stream={screen}
              label={`Screen of ${sharer.name}`}
              className="h-full w-full object-contain"
            />
          )}
        </div>
      )}
      {(self !== undefined || quiet === undefined) && (
        <ul className="flex shrink-0 flex-wrap items-center justify-center gap-3">
          {people.map((person) => (
            <CallTile
              key={person.id}
              person={person}
              isSpeaking={speakerIds.has(person.id)}
              stream={findStream(person.id, "camera")}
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
      {quiet !== undefined && <p className="text-[15px] text-ink-muted">{quiet}</p>}
    </div>
  );
}
