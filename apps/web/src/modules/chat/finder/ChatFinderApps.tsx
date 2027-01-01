import type { ChatSourceId } from "@airdust/contracts";
import { CHAT_SOURCE_NAMES } from "@airdust/shared/accounts/chatSources";

import { SourceBrandIcon } from "../../../ui/icons/source-brand-icon.tsx";
import type { ChatFinder } from "./useChatFinder.ts";

/** Keeps the chats to those of one app. */
export function ChatFinderApps({ finder }: { readonly finder: ChatFinder }) {
  const choices: ReadonlyArray<ChatSourceId | undefined> = [undefined, ...finder.apps];
  return (
    <div
      role="group"
      aria-label="Apps"
      className="flex h-9 shrink-0 [scrollbar-width:none] gap-0.5 overflow-x-auto px-2 pt-2"
    >
      {choices.map((app) => (
        <button
          key={app ?? "all"}
          type="button"
          aria-pressed={finder.app === app}
          onClick={() => finder.chooseApp(app)}
          className="flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-[7px] px-[9px] text-[12.5px] font-medium text-ink-muted hover:text-ink aria-pressed:bg-surface-selected aria-pressed:text-ink"
        >
          {app !== undefined && <SourceBrandIcon kind={app} size={14} isBare />}
          {app === undefined ? "All" : CHAT_SOURCE_NAMES[app]}
        </button>
      ))}
    </div>
  );
}
