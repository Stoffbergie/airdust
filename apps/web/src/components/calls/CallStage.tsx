import type { CallPersonView } from "@airdust/contracts";

import { isRinging, isSomeoneElse, type LiveCall } from "../../lib/calls/callState.ts";
import { fitTiles, type Size } from "../../lib/calls/fitTiles.ts";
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

/** What the line below the tiles takes up. */
const NOTE_LINE_HEIGHT = 40;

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
  if (call.screen.stream !== undefined && call.sharedThing === "screen") {
    return "You are sharing your entire screen";
  }
  if (isRinging(call)) return "Calling…";
  if (call.status === "joining") return call.request.callee ? "Connecting…" : "Joining…";
  if (call.status === "waiting") return "Waiting for someone to let you in";
  if (!hasOthers) return "Nobody else is here yet";
  return call.request.isSoundOnly === true ? describeSoundOnly(call) : undefined;
}

/**
 * The window this side shares. It goes before the screen of someone else, who only stops once Teams
 * told them. An entire screen is not shown, as Airdust would be in it again.
 */
function findOwnWindow({ screen, sharedThing }: LiveCall): MediaStream | undefined {
  return sharedThing === "window" ? screen.stream : undefined;
}

/** Whoever is called is shown at once, also before they come and their sound does. */
function listCallee(call: LiveCall): ReadonlyArray<CallPersonView> {
  const { callee } = call.request;
  if (callee === undefined || call.status !== "joining") return [];
  const { id, displayName: name, avatarUrl } = callee;
  const isMuted = call.people.find(isSomeoneElse)?.isMuted ?? false;
  const silent = { isMuted, hasCamera: false, isSharing: false, soundIds: [] };
  return [{ id, name, avatarUrl, isSelf: false, isOtherDevice: false, ...silent }];
}

/** The own tile, once this side is in. It follows the buttons at once, without waiting for Teams. */
function listSelf(call: LiveCall): ReadonlyArray<CallPersonView> {
  const { people, camera, isMicrophoneOn } = call;
  const self = people.find(({ isSelf }) => isSelf);
  if (self === undefined || !isInCall(call)) return [];
  return [{ ...self, isMuted: !isMicrophoneOn, hasCamera: camera.stream !== undefined }];
}

function pickTileSize(people: ReadonlyArray<CallPersonView>, isShared: boolean, room: Size): Size {
  if (isShared) return SMALL_TILE;
  if (!people.some(({ hasCamera }) => hasCamera)) return PLAIN_TILE;
  const width = fitTiles(people.length, room);
  return { width, height: Math.floor((width * 9) / 16) };
}

/** What somebody shares, or this side when there is no `sharer`. */
function SharedPicture(props: {
  readonly sharer: CallPersonView | undefined;
  readonly stream: MediaStream | undefined;
}) {
  const { sharer, stream } = props;
  return (
    <div className="flex min-h-0 w-full flex-1 items-center justify-center">
      {stream === undefined ? (
        <p className="text-[15px] text-ink-muted">
          {sharer !== undefined && `${nameSharer(sharer)} is sharing a screen`}
        </p>
      ) : (
        <StreamPicture
          stream={stream}
          label={sharer === undefined ? "The window you share" : `Screen of ${sharer.name}`}
          className="h-full w-full object-contain"
        />
      )}
    </div>
  );
}

/** Everyone else in the call, with their cameras and the screen that one of them shares. */
export function CallStage({ call }: { readonly call: LiveCall }) {
  const [stageRef, room] = useElementSize();
  const others = listOthers(call);
  const own = listSelf(call);
  const speakers = useSpeakers([...own, ...others]);
  const note = describeStage(call, others.length > 0);
  const withCamera = others.filter(({ hasCamera }) => hasCamera);
  const cameras = usePickedCameras(withCamera, speakers.ids);
  const inOrder = [...new Set([...cameras, ...withCamera, ...others])];
  const picked = new Set(inOrder.slice(0, MOST_SHOWN));
  const shown = others.filter((person) => picked.has(person));
  const people = [...own, ...listCallee(call), ...(isInCall(call) ? shown : [])];
  const ownWindow = findOwnWindow(call);
  const sharer = ownWindow === undefined ? others.find(({ isSharing }) => isSharing) : undefined;
  const isShared = sharer !== undefined || ownWindow !== undefined;
  const height = note === undefined ? room.height : room.height - NOTE_LINE_HEIGHT;
  const tile = pickTileSize(people, isShared, { ...room, height });
  useWatchedPictures([
    ...(sharer === undefined
      ? []
      : [{ personId: sharer.id, kind: "screen" as const, width: room.width }]),
    ...cameras.map(({ id }) => ({ personId: id, kind: "camera" as const, width: tile.width })),
  ]);
  const findStream = (personId: string, kind: "camera" | "screen") =>
    call.pictures.find((shown) => shown.personId === personId && shown.kind === kind)?.stream;
  const shared = sharer === undefined ? ownWindow : findStream(sharer.id, "screen");
  return (
    <div
      ref={stageRef}
      className="relative flex min-h-0 flex-1 flex-col items-center justify-center-safe gap-3 overflow-y-auto px-8 py-6"
    >
      {own.length === 0 && call.camera.stream !== undefined && (
        <StreamPicture
          stream={call.camera.stream}
          label="Your camera"
          className="absolute right-6 bottom-3 z-10 h-[108px] w-[192px] -scale-x-100 rounded-[14px] bg-soft object-cover"
        />
      )}
      {isShared && <SharedPicture sharer={sharer} stream={shared} />}
      {people.length > 0 && (
        <ul
          className={`flex shrink-0 flex-wrap items-center justify-center gap-3 ${
            isShared ? "max-h-2/5 overflow-y-auto" : ""
          }`}
        >
          {people.map((person) => (
            <CallTile
              key={person.id}
              person={person}
              isSpeaking={speakers.ids.has(person.id)}
              readLoudness={speakers.readLoudness}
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
