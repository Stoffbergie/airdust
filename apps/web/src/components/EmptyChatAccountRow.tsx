import type { ChatSourceId } from "@airdust/contracts";

import { CHAT_SIGN_IN_WORDS, describeSignInWait } from "../lib/chatSignInWords.ts";
import type { ChatSignInWait } from "../lib/useChatSignIn.ts";
import { useRestoreButtonFocus } from "../lib/useRestoreButtonFocus.ts";
import { useWhatsAppSetup } from "../lib/whatsappSetup.ts";
import { ChatSignInWaitRow } from "./ChatSignInWaitRow.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { SettingRow } from "./ui/setting-row.tsx";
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
