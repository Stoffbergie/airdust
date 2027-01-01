import type { ReactNode } from "react";

import type { ChatSourceId } from "@airdust/contracts";
import { CHAT_SOURCE_NAMES, isChatSource } from "@airdust/shared/accounts/chatSources";

import type { AccountSummary, DirectMessageThread } from "../../workspace/workspaceTypes.ts";
import { PresenceMark } from "./presence-mark.tsx";
import { SourceBrandIcon } from "./source-brand-icon.tsx";

/** App a person or conversation is in, or the agent behind a draft. */
export type AvatarApp = ChatSourceId | "mail" | "claude";

/** The app mark for something from this source, when it came from a chat app. */
export function chatAppOf(source: AccountSummary["source"]): AvatarApp | undefined {
  return isChatSource(source) ? source : undefined;
}

const APP_NAME: Record<AvatarApp, string> = {
  ...CHAT_SOURCE_NAMES,
  mail: "Mail",
  claude: "Claude",
};

type Presence = DirectMessageThread["presence"];

/**
 * Puts the app in the lower corner of an avatar. Presence is there too, or above the app. Set
 * `--avatar-ground` on a parent whose background is not the list's, so both stand free of the
 * avatar.
 */
export function AvatarMarks(props: {
  readonly app?: AvatarApp | undefined;
  readonly presence?: Presence | undefined;
  /** For an avatar twice the usual size. */
  readonly isLarge?: boolean;
  readonly children: ReactNode;
}) {
  const { app, presence = "unknown", isLarge = false } = props;
  if (app === undefined && presence === "unknown") return props.children;
  return (
    <span className="relative inline-flex shrink-0">
      {props.children}
      {app !== undefined && (
        <span
          role="img"
          aria-label={APP_NAME[app]}
          className={`absolute -right-[5px] -bottom-[5px] inline-flex items-center justify-center rounded-[5px] bg-[var(--avatar-ground,var(--sheet-canvas))] ${isLarge ? "h-5 w-5" : "h-[15px] w-[15px]"}`}
        >
          <SourceBrandIcon kind={app} size={isLarge ? 17 : 12} isBare />
        </span>
      )}
      <PresenceMark presence={presence} corner={app === undefined ? "lower" : "upper"} />
    </span>
  );
}
