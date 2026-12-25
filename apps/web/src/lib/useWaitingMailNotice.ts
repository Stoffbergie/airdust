import { toast } from "@ui-sdk/react/toast";
import { useEffect } from "react";

import type { WorkspaceSnapshot } from "@airdust/contracts";

import { WAITING_FOR_MAIL } from "./heldMailActions.ts";

/** Says what to do for as long as a mail waits for Apple Mail to answer. */
export function useWaitingMailNotice(snapshot: WorkspaceSnapshot | null): void {
  const isWaiting = snapshot?.unsentMail?.some((mail) => mail.state === "waiting") === true;
  useEffect(() => {
    if (!isWaiting) return;
    const notice = toast(WAITING_FOR_MAIL, { duration: Infinity });
    return () => toast.dismiss(notice);
  }, [isWaiting]);
}
