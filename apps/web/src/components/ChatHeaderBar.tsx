import { Hash, UserRound } from "lucide-react";
import type { ReactNode } from "react";

import { CHAT_COLUMN_START } from "../lib/chatColumn.ts";
import type { DirectMessageThread } from "../lib/workspaceTypes.ts";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { PresenceMark } from "./ui/presence-mark.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

type Face = Pick<DirectMessageThread, "initials" | "tint" | "avatarUrl" | "presence">;

const APP_NAME = { teams: "Microsoft Teams", slack: "Slack" };

/** Who or what a conversation is with, and the app and workspace it is in. */
interface ChatHeading {
  readonly name: string;
  readonly source: "teams" | "slack";
  readonly workspaceName: string;
  /** Absent for a channel. */
  readonly face?: Face | undefined;
}

function HeadingFace({ face }: { readonly face: Face | undefined }) {
  if (face === undefined) {
    return <Hash size={17} strokeWidth={2.2} aria-hidden="true" className="text-ink-muted" />;
  }
  if (face.initials === "" && face.avatarUrl === undefined) {
    return <UserRound size={17} strokeWidth={2} aria-hidden="true" className="text-ink-muted" />;
  }
  return (
    <>
      <AvatarBadge initials={face.initials} tint={face.tint} avatarUrl={face.avatarUrl} size="md" />
      <PresenceMark presence={face.presence} />
    </>
  );
}

/** Top line of a conversation. Its name stands on the same edge as the messages under it. */
export function ChatHeaderBar(props: {
  readonly heading: ChatHeading | undefined;
  /** Buttons on the right. */
  readonly children: ReactNode;
}) {
  const { heading } = props;
  return (
    <header
      className={`flex h-[54px] shrink-0 items-center justify-between gap-4 border-b border-hairline pr-4 ${CHAT_COLUMN_START}`}
    >
      {heading !== undefined && (
        <div className="grid min-w-0 flex-1 grid-cols-[40px_repeat(2,minmax(0,max-content))] items-center">
          <span className="flex items-center">
            <span className="relative inline-flex h-7 w-7 items-center justify-center">
              <HeadingFace face={heading.face} />
            </span>
          </span>
          <h2 className="truncate text-[15px] font-semibold text-ink">{heading.name}</h2>
          <span className="ml-3 flex min-w-0 items-center gap-1.5 text-[12.5px] text-ink-muted">
            <span role="img" aria-label={APP_NAME[heading.source]} title={APP_NAME[heading.source]}>
              <SourceBrandIcon kind={heading.source} size={17} />
            </span>
            <span className="truncate">{heading.workspaceName}</span>
          </span>
        </div>
      )}
      <div className="ml-auto inline-flex shrink-0 items-center gap-1">{props.children}</div>
    </header>
  );
}
