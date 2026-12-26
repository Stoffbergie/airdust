import { UsersRound } from "lucide-react";

import type { ChatChannel, DirectMessageThread } from "../../lib/workspaceTypes.ts";
import { AvatarBadge } from "./avatar-badge.tsx";
import { type AvatarApp, AvatarMarks } from "./avatar-marks.tsx";
import { ChannelEmblem } from "./channel-emblem.tsx";

/** What is needed to draw the person or the people a conversation is with. */
type ChatFace = Pick<
  DirectMessageThread,
  "initials" | "tint" | "avatarUrl" | "presence" | "groupAvatars" | "isGroup"
>;

type ChatAvatarSize = "sm" | "md" | "tile";

const GROUP_BOX: Record<ChatAvatarSize, string> = {
  sm: "h-6 w-6",
  md: "h-7 w-7",
  tile: "h-[46px] w-[46px]",
};

const MEMBER_SIZE = { sm: "2xs", md: "xs", tile: "md" } as const;

const GROUP_ICON: Record<ChatAvatarSize, number> = { sm: 13, md: 15, tile: 22 };

const UNKNOWN_MEMBER = { initials: "" };

function GroupPicture(props: {
  readonly faces: NonNullable<ChatFace["groupAvatars"]>;
  readonly size: ChatAvatarSize;
}) {
  const { faces, size } = props;
  const [front, back = UNKNOWN_MEMBER] = faces;
  const hasPicture = faces.some((face) => face.avatarUrl !== undefined);
  if (!hasPicture || front === undefined) {
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center rounded-full bg-avatar-blank text-ink-secondary ${GROUP_BOX[size]}`}
      >
        <UsersRound size={GROUP_ICON[size]} strokeWidth={2.2} aria-hidden="true" />
      </span>
    );
  }
  return (
    <span className={`relative inline-flex shrink-0 ${GROUP_BOX[size]}`}>
      <span className="absolute top-0 right-0 inline-flex">
        <AvatarBadge {...back} size={MEMBER_SIZE[size]} />
      </span>
      <span className="absolute bottom-0 left-0 inline-flex rounded-full bg-[var(--avatar-ground,var(--sheet-canvas))] ring-[1.5px] ring-[var(--avatar-ground,var(--sheet-canvas))]">
        <AvatarBadge {...front} size={MEMBER_SIZE[size]} />
      </span>
    </span>
  );
}

/** The person or group a conversation is with: their pictures, or initials without one. */
function ChatFaceAvatar(props: {
  readonly face: ChatFace;
  readonly app?: AvatarApp | undefined;
  readonly size?: ChatAvatarSize;
}) {
  const { face, app, size = "md" } = props;
  if (face.isGroup) {
    return (
      <AvatarMarks app={app} isLarge={size === "tile"}>
        <GroupPicture faces={face.groupAvatars ?? []} size={size} />
      </AvatarMarks>
    );
  }
  return (
    <AvatarBadge
      initials={face.initials}
      tint={face.tint}
      avatarUrl={face.avatarUrl}
      app={app}
      presence={face.presence}
      size={size}
    />
  );
}

/** The person, group or channel a conversation is with, marked with the app it is in. */
export function ChatAvatar(props: {
  readonly chat: ChatChannel | DirectMessageThread;
  readonly size?: ChatAvatarSize;
}) {
  const { chat, size = "md" } = props;
  return "isGroup" in chat ? (
    <ChatFaceAvatar face={chat} app={chat.source} size={size} />
  ) : (
    <ChannelEmblem app={chat.source} size={size} />
  );
}
