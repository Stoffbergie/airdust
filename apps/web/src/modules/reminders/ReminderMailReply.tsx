import { type ReactNode, useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { ReminderOriginView } from "@airdust/contracts";
import { findShownMessage } from "@airdust/shared/mail/mailMessageId";

import type { MailThreadDetail } from "../../workspace/workspaceTypes.ts";
import { MailReplyBar } from "../mail/reply/MailReplyBar.tsx";
import { markDraftOpen } from "../writing/drafts/draftActivity.ts";
import { toSentText } from "../writing/drafts/draftText.ts";
import type { ReminderReplyActions } from "./reminderTools.ts";

/** Loads the thread of a mail, again with every `revision` of the workspace. */
function useMailThread(inboxId: string | undefined, revision: number): MailThreadDetail | null {
  const [thread, setThread] = useState<MailThreadDetail | null>(null);
  useEffect(() => {
    if (inboxId === undefined || revision < 0) return undefined;
    let isCurrent = true;
    void callDaemonRpc<MailThreadDetail | null>("mail.getDetail", { inboxId })
      .then((loaded) => {
        if (isCurrent) setThread(loaded);
      })
      .catch(() => undefined);
    return () => {
      isCurrent = false;
    };
  }, [inboxId, revision]);
  return thread;
}

/** The answer to the mail a reminder came from. */
export function ReminderMailReply(props: {
  readonly origin: ReminderOriginView;
  readonly draftKey: string;
  readonly revision: number;
  readonly column: string;
  readonly heading: ReactNode;
  readonly actions: ReminderReplyActions;
  readonly onSent: (sending: Promise<boolean>) => void;
}) {
  const { origin, draftKey, actions, onSent } = props;
  const thread = useMailThread(origin.inboxId, props.revision);
  const asked = findShownMessage(thread?.messages ?? [], origin.targetId);
  const isRendered = thread !== null && asked !== undefined;
  useEffect(() => (isRendered ? markDraftOpen(draftKey) : undefined), [isRendered, draftKey]);
  if (thread === null || asked === undefined) return null;
  const { inboxId, accountId } = thread;
  return (
    <MailReplyBar
      item={{ id: inboxId, accountId }}
      draftKey={draftKey}
      column={props.column}
      heading={props.heading}
      messages={thread.messages}
      messageToAnswerId={asked.id}
      isOpenedGone={false}
      accountAddress={thread.accountAddress}
      contacts={actions.contacts}
      allowSend={actions.allowSend}
      onEnableSend={actions.onEnableSend}
      onSendStarted={onSent}
      onSendReply={(text, target) =>
        actions.onSendMail({ inboxId, ...toSentText(text, "markdown"), ...target }, draftKey)
      }
    />
  );
}
