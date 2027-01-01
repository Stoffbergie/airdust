import type { ChatSourceId } from "@airdust/contracts";
import { CHAT_SOURCE_NAMES } from "@airdust/shared/accounts/chatSources";

import { ActionButton } from "../../../ui/controls/action-button.tsx";
import { SettingRow } from "../../../ui/setting-row.tsx";
import type { ChatSignInWait } from "./useChatSignIn.ts";

/** Says what to do in the app, in the place of the button that was pressed. */
export function ChatSignInWaitRow(props: {
  readonly name: string;
  readonly note?: string | undefined;
  readonly source: ChatSourceId;
  readonly help: string;
  readonly wait: ChatSignInWait;
}) {
  const focusWhenLost = (button: HTMLButtonElement | null) => {
    if (document.activeElement === document.body) button?.focus();
  };
  return (
    <div role="status">
      <SettingRow name={props.name} note={props.note} detail={props.help}>
        <div className="flex max-w-full flex-wrap items-center gap-2">
          <ActionButton tone="soft" onClick={props.wait.onCancel}>
            Cancel
          </ActionButton>
          <ActionButton ref={focusWhenLost} onClick={props.wait.onOpenApp}>
            {`Open ${CHAT_SOURCE_NAMES[props.source]}`}
          </ActionButton>
        </div>
      </SettingRow>
    </div>
  );
}
