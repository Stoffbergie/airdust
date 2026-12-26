import { useRefusedMoveNotice } from "./useRefusedMoveNotice.ts";
import { useReminderRemovalNotice } from "./useReminderRemovalNotice.ts";
import { useWindowFocus } from "./useWindowFocus.ts";

/**
 * Says once what Apple Mail or Apple Reminders did not do after all. Waits until the person is in
 * the window, because each notice is handed over only once.
 */
export function useRefusedChangeNotices(revision: number): void {
  const isFocused = useWindowFocus();
  const shownRevision = isFocused ? revision : 0;
  useRefusedMoveNotice(shownRevision);
  useReminderRemovalNotice(shownRevision);
}
