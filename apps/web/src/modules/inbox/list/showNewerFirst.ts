/** What can be done with the open Inbox item from its pane or the keyboard. */
interface OpenItemActions {
  readonly onSettle: (id: string) => void;
  readonly onArchive: (id: string) => void;
  readonly onDelete: (id: string) => void;
  readonly onSetUnread: (id: string, unread: boolean) => Promise<boolean>;
  readonly onOpenSnooze: () => void;
  readonly onOpenSnoozeFor: (id: string) => void;
}

/** Makes every action show the row's newer mention first, so none is put away before it was seen. */
export function showNewerFirst(showNewer: () => void): OpenItemActions {
  return {
    onSettle: showNewer,
    onArchive: showNewer,
    onDelete: showNewer,
    onSetUnread: async () => {
      showNewer();
      return false;
    },
    onOpenSnooze: showNewer,
    onOpenSnoozeFor: showNewer,
  };
}
