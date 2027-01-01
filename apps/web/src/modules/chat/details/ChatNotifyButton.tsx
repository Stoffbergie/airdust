import { useEffect } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { ChatNotifyView } from "@airdust/contracts";

import { IconButton } from "../../../ui/controls/icon-button.tsx";
import { type FillableIconName, Icon, type IconName } from "../../../ui/icons/icon.tsx";
import type { MenuEntry } from "../../../ui/popups/menu-entry.tsx";
import { PopMenu } from "../../../ui/popups/pop-menu.tsx";
import { showFailure } from "../../../window/notices.ts";

interface Choice {
  readonly label: string;
  /** The same in a sentence, for who points at the bell. */
  readonly words: string;
  readonly icon: IconName;
  /** Absent for an icon without a filled drawing. */
  readonly chosenIcon?: FillableIconName;
}

const REACHES: ReadonlyArray<Choice & { readonly reach: ChatNotifyView["reach"] }> = [
  {
    reach: "everything",
    label: "Every message",
    words: "Every message comes in as new",
    icon: "chat",
    chosenIcon: "chat",
  },
  {
    reach: "posts",
    label: "New posts",
    words: "New posts, mentions and answers to you come in as new",
    icon: "hash",
  },
  {
    reach: "mentions",
    label: "Only mentions",
    words: "Only mentions come in as new",
    icon: "at",
    chosenIcon: "at",
  },
];

const QUIET_TIMES: ReadonlyArray<
  Choice & { readonly quietFor: NonNullable<ChatNotifyView["quietFor"]> }
> = [
  {
    quietFor: "hour",
    label: "For an hour",
    words: "Muted for an hour",
    icon: "clock",
    chosenIcon: "clock",
  },
  {
    quietFor: "tomorrow",
    label: "Until tomorrow",
    words: "Muted until tomorrow",
    icon: "moon",
    chosenIcon: "moon",
  },
  {
    quietFor: "always",
    label: "Always",
    words: "Muted",
    icon: "bell-off",
    chosenIcon: "bell-off",
  },
];

function describeReach({ reach, quietFor }: ChatNotifyView): string {
  return (
    REACHES.find((choice) => choice.reach === reach)?.words ??
    QUIET_TIMES.find((choice) => choice.quietFor === quietFor)?.words ??
    "Muted"
  );
}

function toEntry(
  choice: Choice,
  { id, isChosen, onSelect }: Pick<MenuEntry & { type: "item" }, "id" | "isChosen" | "onSelect">,
): MenuEntry {
  const { label, icon, chosenIcon } = choice;
  const isFilled = isChosen === true && chosenIcon !== undefined;
  return {
    type: "item",
    id,
    label,
    icon: isFilled ? <Icon name={chosenIcon} filled /> : <Icon name={icon} />,
    isChosen,
    onSelect,
  };
}

function listChoices(
  { notify, isChannel }: { readonly notify: ChatNotifyView; readonly isChannel: boolean },
  onChoose: (next: ChatNotifyView) => void,
): ReadonlyArray<MenuEntry> {
  const isMuted = notify.reach === "nothing";
  const reaches = REACHES.filter(({ reach }) => isChannel || reach !== "posts");
  return [
    { type: "label", id: "reach", label: "What comes in as new" },
    ...reaches.map((choice) =>
      toEntry(choice, {
        id: choice.reach,
        isChosen: notify.reach === choice.reach,
        onSelect: () => onChoose({ reach: choice.reach }),
      }),
    ),
    { type: "label", id: "mute", label: "Mute" },
    ...QUIET_TIMES.map((choice) =>
      toEntry(choice, {
        id: choice.quietFor,
        isChosen: isMuted && (notify.quietFor ?? "always") === choice.quietFor,
        onSelect: () => onChoose({ reach: "nothing", quietFor: choice.quietFor }),
      }),
    ),
  ];
}

/**
 * The bell of a conversation, with a menu for which of its messages come into the inbox. It has a
 * line through it while none do.
 */
export function ChatNotifyButton(props: {
  readonly channelId: string;
  readonly notify: ChatNotifyView;
  readonly isChannel: boolean;
  /** While the menu is open, the messages can show what the choice means. */
  readonly onLookedAt: (isLookedAt: boolean) => void;
}) {
  const { channelId, notify, isChannel, onLookedAt } = props;
  useEffect(() => () => onLookedAt(false), [onLookedAt]);
  const choose = (next: ChatNotifyView) =>
    void callDaemonRpc("chat.setNotify", { channelId, notify: next }).catch((err: unknown) =>
      showFailure(err, "Could not change this"),
    );
  return (
    <PopMenu
      label="What comes in as new"
      trigger={
        <IconButton label={describeReach(notify)}>
          <Icon name={notify.reach === "nothing" ? "bell-off" : "bell"} />
        </IconButton>
      }
      items={listChoices({ notify, isChannel }, choose)}
      onOpenChange={onLookedAt}
      reselect
    />
  );
}
