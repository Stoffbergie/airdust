import type { ChatSourceId } from "@airdust/contracts";

import { useRestoreButtonFocus } from "../../../ui/behaviour/useRestoreButtonFocus.ts";
import { ActionButton } from "../../../ui/controls/action-button.tsx";
import { SettingRow } from "../../../ui/setting-row.tsx";
import { ChatSignInWaitRow } from "./ChatSignInWaitRow.tsx";
import { CHAT_SIGN_IN_WORDS, describeSignInWait } from "./chatSignInWords.ts";
import type { ChatSignInWait } from "./useChatSignIn.ts";
import { useWhatsAppSetup } from "./whatsappSetup.ts";
import { WhatsAppSetupSteps } from "./WhatsAppSetupSteps.tsx";

interface EmptyRowProps {
  readonly source: ChatSourceId;
  readonly isSigningIn: boolean;
  readonly wait: ChatSignInWait | undefined;
  readonly failureReason: string | undefined;
  readonly onKeyboardSignIn: () => void;
  readonly onSignIn: () => void;
}

function AddAccountRow(props: EmptyRowProps) {
  const { buttonRef, rememberFocus } = useRestoreButtonFocus(
    props.isSigningIn || props.wait !== undefined,
  );
  const words = CHAT_SIGN_IN_WORDS[props.source];
  if (props.wait !== undefined) {
    return (
      <ChatSignInWaitRow
        name={words.signedOut}
        source={props.source}
        help={describeSignInWait(props.source, undefined, props.wait.hasOthers)}
        wait={props.wait}
      />
    );
  }
  return (
    <SettingRow
      name={words.signedOut}
      note={props.isSigningIn ? words.busyNote : undefined}
      detail={props.isSigningIn ? undefined : props.failureReason}
    >
      {props.isSigningIn ? (
        <span aria-live="polite" className="px-2 text-[13.5px] font-medium text-ink-muted">
          {words.busyLabel}
        </span>
      ) : (
        <ActionButton
          ref={buttonRef}
          onClick={() => {
            if (rememberFocus()) props.onKeyboardSignIn();
            props.onSignIn();
          }}
        >
          {words.first}
        </ActionButton>
      )}
    </SettingRow>
  );
}

/** Adds WhatsApp by itself after the last step. Where all was there already, a button does. */
function AddWhatsAppRow(props: EmptyRowProps) {
  const { view, isMissing } = useWhatsAppSetup({ onDone: props.onSignIn });
  if (view === undefined) return null;
  return isMissing ? <WhatsAppSetupSteps view={view} /> : <AddAccountRow {...props} />;
}

/** What stands in Settings where a chat app has no account yet. */
export function EmptyChatAccountRow(props: EmptyRowProps) {
  return props.source === "whatsapp" ? <AddWhatsAppRow {...props} /> : <AddAccountRow {...props} />;
}
