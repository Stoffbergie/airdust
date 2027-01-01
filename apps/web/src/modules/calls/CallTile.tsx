import { useCallback } from "react";

import type { CallPersonView } from "@airdust/contracts";
import { buildSenderVisual } from "@airdust/shared/people/senderVisual";

import { AvatarBadge } from "../../ui/icons/avatar-badge.tsx";
import { Icon } from "../../ui/icons/icon.tsx";
import { SoundBars } from "./lobby/SoundBars.tsx";
import { StreamPicture } from "./StreamPicture.tsx";

/** From this width on a tile has room for a large picture of the person. */
const ROOMY = 220;

function describePerson({ isSelf, isOtherDevice, name }: CallPersonView): string {
  if (isSelf) return "You";
  return isOtherDevice ? "You, on another device" : name;
}

/** One person in the call: their camera, or else their picture, with their name and sound. */
export function CallTile(props: {
  readonly person: CallPersonView;
  readonly isSpeaking: boolean;
  readonly readLoudness: (personId: string) => number;
  readonly stream: MediaStream | undefined;
  readonly width: number;
  readonly height: number;
}) {
  const { person, isSpeaking, readLoudness, stream, width, height } = props;
  const { initials, tint } = buildSenderVisual(person.name);
  const readPersonLoudness = useCallback(() => readLoudness(person.id), [readLoudness, person.id]);
  const hasPicture = stream !== undefined;
  const name = (
    <span
      className={`flex max-w-full min-w-0 items-center gap-1.5 text-[14px] ${
        hasPicture
          ? `absolute bottom-2 left-2 max-w-[calc(100%-16px)] rounded-full px-2.5 py-1 text-[12.5px] text-white transition-colors duration-200 ${isSpeaking ? "bg-black/85" : "bg-black/60"}`
          : "text-ink"
      }`}
    >
      <span className="truncate">{describePerson(person)}</span>
      {isSpeaking && (
        <>
          <SoundBars
            readLoudness={readPersonLoudness}
            className="h-4 shrink-0 gap-[2px]"
            barClassName="w-[2px] bg-current"
          />
          <span className="sr-only">Speaking</span>
        </>
      )}
      {person.isMuted && (
        <Icon
          name="mic-off"
          size="small"
          label="Muted"
          className={`shrink-0 ${hasPicture ? "text-white" : "text-ink-muted"}`}
        />
      )}
    </span>
  );
  return (
    <li
      data-speaking={isSpeaking}
      style={{ width, height }}
      className={`relative flex shrink-0 flex-col items-center justify-center overflow-hidden rounded-[18px] px-3 transition-colors duration-200 ${
        width < ROOMY ? "gap-2" : "gap-4"
      } ${isSpeaking ? "bg-ink/[0.17]" : "bg-soft"}`}
    >
      <AvatarBadge
        initials={initials}
        tint={tint}
        avatarUrl={person.avatarUrl}
        size={width < ROOMY ? "tile" : "xl"}
      />
      {hasPicture && (
        <StreamPicture
          stream={stream}
          label={person.isSelf ? "Your camera" : `Camera of ${person.name}`}
          className={`absolute inset-0 h-full w-full object-cover ${person.isSelf ? "-scale-x-100" : ""}`}
        />
      )}
      {name}
    </li>
  );
}
