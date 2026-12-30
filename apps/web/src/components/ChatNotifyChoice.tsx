import { Bell, BellOff } from "lucide-react";
import { useRef } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { ChatNotifyView } from "@airdust/contracts";

import { showFailure } from "../lib/notices.ts";
import type { MenuEntry } from "./ui/menu-entry.tsx";
import { PopMenu } from "./ui/pop-menu.tsx";

const REACHES = [
  { reach: "everything", label: "Every message", words: "Every message reaches your inbox" },
  {
    reach: "posts",
    label: "New posts",
    words: "New posts, mentions and answers to you reach your inbox",
  },
  { reach: "mentions", label: "Only mentions", words: "Only mentions reach your inbox" },
] as const;

const QUIET_TIMES = [
  { quietFor: "hour", label: "For an hour", words: "Muted for an hour" },
  { quietFor: "tomorrow", label: "Until tomorrow", words: "Muted until tomorrow" },
  { quietFor: "always", label: "Always", words: "Muted" },
] as const;

function describeReach({ reach, quietFor }: ChatNotifyView): string {
  return (
    REACHES.find((choice) => choice.reach === reach)?.words ??
    QUIET_TIMES.find((choice) => choice.quietFor === quietFor)?.words ??
    "Muted"
  );
}

function listChoices(
  { notify, isChannel }: { readonly notify: ChatNotifyView; readonly isChannel: boolean },
  onChoose: (next: ChatNotifyView) => void,
): ReadonlyArray<MenuEntry> {
  const isMuted = notify.reach === "nothing";
  return [
    { type: "label", id: "reach", label: "What reaches your inbox" },
    ...REACHES.filter(({ reach }) => isChannel || reach !== "posts").map(({ reach, label }) => ({
      type: "item" as const,
      id: reach,
      label,
      isChosen: notify.reach === reach,
      onSelect: () => onChoose({ reach }),
    })),
    { type: "label", id: "mute", label: "Mute" },
    ...QUIET_TIMES.map(({ quietFor, label }) => ({
      type: "item" as const,
      id: quietFor,
      label,
      isChosen: isMuted && (notify.quietFor ?? "always") === quietFor,
      onSelect: () => onChoose({ reach: "nothing", quietFor }),
    })),
  ];
}

/** Says which messages of a conversation come into the inbox, with a menu to change that. */
export function ChatNotifyChoice(props: {
  readonly channelId: string;
  readonly notify: ChatNotifyView;
  readonly isOneToOne: boolean;
  readonly isChannel: boolean;
  /** While the pointer or focus is on it, the messages can show what a choice means. */
  readonly onLookedAt: (isLookedAt: boolean) => void;
}) {
  const { channelId, notify, onLookedAt } = props;
  const isHoveredRef = useRef(false);
  const isFocusedRef = useRef(false);
  const syncLookedAt = () => onLookedAt(isHoveredRef.current || isFocusedRef.current);
  const choose = (next: ChatNotifyView) =>
    void callDaemonRpc("chat.setNotify", { channelId, notify: next }).catch((err: unknown) =>
      showFailure(err, "Could not change this"),
    );
  const isMuted = notify.reach === "nothing";
  const BellIcon = isMuted ? BellOff : Bell;
  return (
    <div
      role="group"
      aria-label="What comes into the inbox"
      onPointerEnter={() => {
        isHoveredRef.current = true;
        syncLookedAt();
      }}
      onPointerLeave={() => {
        isHoveredRef.current = false;
        syncLookedAt();
      }}
      onFocus={() => {
        isFocusedRef.current = true;
        syncLookedAt();
      }}
      onBlur={() => {
        isFocusedRef.current = false;
        syncLookedAt();
      }}
      className="flex items-center gap-3 border-hairline not-first:border-t not-first:pt-5"
    >
      <span
        aria-hidden="true"
        className="inline-flex w-[18px] shrink-0 justify-center text-ink-muted"
      >
        <BellIcon size={18} strokeWidth={1.6} />
      </span>
      <p className="min-w-0 flex-1 text-[14px] leading-5 text-ink">{describeReach(notify)}</p>
      <PopMenu
        label="What reaches your inbox"
        trigger={
          <button
            type="button"
            className="airdust-press h-[34px] shrink-0 cursor-pointer rounded-[10px] bg-soft px-3.5 text-[13.5px] font-semibold text-ink hover:bg-soft-strong"
          >
            {props.isOneToOne && !isMuted ? "Mute" : "Change"}
          </button>
        }
        items={listChoices(props, choose)}
        side="top"
        reselect
      />
    </div>
  );
}
