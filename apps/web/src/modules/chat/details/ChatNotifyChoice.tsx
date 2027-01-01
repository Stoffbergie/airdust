import { useRef } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { ChatNotifyView } from "@airdust/contracts";

import { Icon } from "../../../ui/icons/icon.tsx";
import type { MenuEntry } from "../../../ui/popups/menu-entry.tsx";
import { PopMenu } from "../../../ui/popups/pop-menu.tsx";
import { showFailure } from "../../../window/notices.ts";

const REACHES = [
  { reach: "everything", label: "Every message", words: "Every message comes in as new" },
  {
    reach: "posts",
    label: "New posts",
    words: "New posts, mentions and answers to you come in as new",
  },
  { reach: "mentions", label: "Only mentions", words: "Only mentions come in as new" },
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
    { type: "label", id: "reach", label: "What comes in as new" },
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
  const bell = isMuted ? "bell-off" : "bell";
  return (
    <div
      role="group"
      aria-label="What comes in as new"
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
        <Icon name={bell} size="large" />
      </span>
      <p className="min-w-0 flex-1 text-[14px] leading-5 text-ink">{describeReach(notify)}</p>
      <PopMenu
        label="What comes in as new"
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
