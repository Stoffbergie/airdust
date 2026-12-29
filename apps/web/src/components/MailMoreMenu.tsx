import { toast } from "@ui-sdk/react/toast";
import { Folder, Link, Mail, MailOpen, MoreVertical, Printer, Trash2 } from "lucide-react";
import { useCallback, useState } from "react";

import { isDesktopHost } from "../lib/desktopHost.ts";
import type { ChosenFolder } from "../lib/moveFolders.ts";
import type { MailThreadDetail } from "../lib/workspaceTypes.ts";
import { listAgentCopyEntries } from "./AgentCopyButton.tsx";
import { MailFolderPicker } from "./MailFolderPicker.tsx";
import { MailPrintDialog } from "./MailPrintDialog.tsx";
import type { MenuEntry } from "./ui/menu-entry.tsx";
import { PopMenu } from "./ui/pop-menu.tsx";

const ICON = { size: 16, strokeWidth: 1.7 } as const;

/** What can be done with a conversation of the inbox. A mail that is only listed has none of it. */
export interface MailFiling {
  readonly inboxId: string;
  readonly isUnread: boolean;
  readonly onToggleUnread: () => void;
  readonly onMoveToFolder: (folder: ChosenFolder) => void;
  readonly onDelete: () => void;
}

async function copyLink(link: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(link);
  } catch {
    toast("The link could not be copied");
  }
}

function listEntries(options: {
  readonly filing: MailFiling | undefined;
  readonly link: string | undefined;
  readonly copyId: string | undefined;
  readonly onMove: () => void;
  readonly onPrint: (() => void) | undefined;
}): ReadonlyArray<MenuEntry> {
  const { filing, link, onMove, onPrint } = options;
  const entries: Array<MenuEntry> = [];
  const add = (
    id: string,
    entry: Pick<MenuEntry & { type: "item" }, "label" | "icon" | "onSelect">,
  ) => entries.push({ type: "item", id, ...entry });
  if (filing !== undefined) {
    add(filing.isUnread ? "read" : "unread", {
      label: filing.isUnread ? "Mark as read" : "Mark as unread",
      icon: filing.isUnread ? <MailOpen {...ICON} /> : <Mail {...ICON} />,
      onSelect: filing.onToggleUnread,
    });
    add("move", { label: "Move to…", icon: <Folder {...ICON} />, onSelect: onMove });
  }
  if (onPrint !== undefined) {
    add("print", { label: "Print…", icon: <Printer {...ICON} />, onSelect: onPrint });
  }
  if (link !== undefined) {
    add("link", {
      label: "Copy link",
      icon: <Link {...ICON} />,
      onSelect: () => void copyLink(link),
    });
  }
  if (options.copyId !== undefined) entries.push(...listAgentCopyEntries(options.copyId));
  if (filing !== undefined) {
    entries.push(
      { type: "separator", id: "before-delete" },
      {
        type: "item",
        id: "delete",
        label: "Delete",
        icon: <Trash2 {...ICON} />,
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
    copyId: messageId ?? detail?.inboxId,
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
            <MoreVertical size={17} strokeWidth={1.6} aria-hidden="true" />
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
