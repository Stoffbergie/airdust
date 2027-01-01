import { useWindowFocus } from "../../window/useWindowFocus.ts";
import { useReminderRemovalNotice } from "../reminders/useReminderRemovalNotice.ts";
import { useRefusedMoveNotice } from "./useRefusedMoveNotice.ts";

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
