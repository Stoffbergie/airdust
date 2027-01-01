import { useCallback, useState } from "react";

import { Icon } from "../../../ui/icons/icon.tsx";
import type { MenuEntry } from "../../../ui/popups/menu-entry.tsx";
import { PopMenu } from "../../../ui/popups/pop-menu.tsx";
import { isDesktopHost } from "../../../window/desktopHost.ts";
import type { MailThreadDetail } from "../../../workspace/workspaceTypes.ts";
import { listAgentCopyEntries } from "../../agents/AgentCopyButton.tsx";
import { copyLink } from "../../links/copyLink.ts";
import { MailFolderPicker } from "../folders/MailFolderPicker.tsx";
import type { ChosenFolder } from "../folders/moveFolders.ts";
import { MailPrintDialog } from "../print/MailPrintDialog.tsx";

/** What can be done with a conversation of the inbox. A mail that is only listed has none of it. */
export interface MailFiling {
  readonly inboxId: string;
  readonly isUnread: boolean;
  /** Absent for a settled mail that its flag keeps in the list, which is always read. */
  readonly onToggleUnread: (() => void) | undefined;
  readonly onMoveToFolder: (folder: ChosenFolder) => void;
  readonly onDelete: () => void;
}

function listEntries(options: {
  readonly filing: MailFiling | undefined;
  readonly link: string | undefined;
  readonly copyId: string;
  readonly onMove: () => void;
  readonly onPrint: (() => void) | undefined;
}): ReadonlyArray<MenuEntry> {
  const { filing, link, onMove, onPrint } = options;
  const entries: Array<MenuEntry> = [];
  const add = (
    id: string,
    entry: Pick<MenuEntry & { type: "item" }, "label" | "icon" | "onSelect">,
  ) => entries.push({ type: "item", id, ...entry });
  if (filing?.onToggleUnread !== undefined) {
    add(filing.isUnread ? "read" : "unread", {
      label: filing.isUnread ? "Mark as read" : "Mark as unread",
      icon: filing.isUnread ? <Icon name="mail-open" /> : <Icon name="mail" />,
      onSelect: filing.onToggleUnread,
    });
  }
  if (filing !== undefined) {
    add("move", { label: "Move to…", icon: <Icon name="folder" />, onSelect: onMove });
  }
  if (onPrint !== undefined) {
    add("print", { label: "Print…", icon: <Icon name="printer" />, onSelect: onPrint });
  }
  if (link !== undefined) {
    add("link", {
      label: "Copy link",
      icon: <Icon name="link" />,
      onSelect: () => void copyLink(link),
    });
  }
  entries.push(...listAgentCopyEntries(options.copyId));
  if (filing !== undefined) {
    entries.push(
      { type: "separator", id: "before-delete" },
      {
        type: "item",
        id: "delete",
        label: "Delete",
        icon: <Icon name="trash" />,
        danger: true,
        onSelect: filing.onDelete,
      },
    );
  }
  return entries;
}

/** The rest of what can be done with an open conversation. */
export function MailMoreMenu(props: {
  readonly buttonClass: string;
  readonly filing: MailFiling | undefined;
  /** The conversation once it is read, with the mail that is meant when only one is. */
  readonly detail: MailThreadDetail | undefined;
  readonly messageId: string | undefined;
  readonly copyId: string;
}) {
  const { filing, detail, messageId } = props;
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const [opened, setOpened] = useState<{
    readonly kind: "folders" | "print";
    readonly inboxId: string;
  }>();
  const activeInboxId = filing?.inboxId ?? detail?.inboxId;
  if (opened !== undefined && opened.inboxId !== activeInboxId) setOpened(undefined);
  const closeFor = useCallback(
    (inboxId: string) =>
      setOpened((current) => (current?.inboxId === inboxId ? undefined : current)),
    [],
  );
  const mail =
    messageId === undefined ? undefined : detail?.messages.find(({ id }) => id === messageId);
  const canPrint = detail !== undefined && isDesktopHost();
  const entries = listEntries({
    filing,
    link: mail?.link,
    copyId: props.copyId,
    onMove: () => {
      if (filing !== undefined) setOpened({ kind: "folders", inboxId: filing.inboxId });
    },
    onPrint: canPrint ? () => setOpened({ kind: "print", inboxId: detail.inboxId }) : undefined,
  });
  if (entries.length === 0) return null;
  const isShowingFolders =
    opened?.kind === "folders" && filing !== undefined && opened.inboxId === filing.inboxId;
  const isShowingPrint =
    opened?.kind === "print" && detail !== undefined && opened.inboxId === detail.inboxId;
  return (
    <>
      <PopMenu
        label="More actions"
        trigger={
          <button
            ref={setButton}
            type="button"
            aria-label="More actions"
            className={props.buttonClass}
          >
            <Icon name="more" />
          </button>
        }
        items={entries}
      />
      {isShowingFolders && (
        <MailFolderPicker
          inboxId={filing.inboxId}
          anchor={button}
          onPick={filing.onMoveToFolder}
          onClose={() => closeFor(filing.inboxId)}
        />
      )}
      {isShowingPrint && (
        <MailPrintDialog
          detail={detail}
          messageId={messageId}
          onClose={() => closeFor(detail.inboxId)}
        />
      )}
    </>
  );
}
