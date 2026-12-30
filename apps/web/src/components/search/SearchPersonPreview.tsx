import type { ChatPersonView, SearchResultView } from "@airdust/contracts";

import { openDesktopCall } from "../../lib/desktopHost.ts";
import { formatRecipient, type SearchCommandActions } from "../../lib/search/searchCommands.ts";
import { ActionButton } from "../ui/action-button.tsx";
import { AvatarBadge } from "../ui/avatar-badge.tsx";
import { chatAppOf } from "../ui/avatar-marks.tsx";
import { describePresence, presenceTextTone } from "../ui/presence-mark.tsx";

/** Who someone is, whether they are there, and what to start with them. */
export function SearchPersonPreview(props: {
  readonly result: SearchResultView;
  readonly person: ChatPersonView | undefined;
  readonly actions: SearchCommandActions;
  readonly onOpen: () => void;
  readonly onClose: () => void;
}) {
  const { result, person, actions, onOpen, onClose } = props;
  const { title, email = person?.email, chatId, personId } = result;
  const { startEmail, startChat } = actions;
  const presence = person?.presence ?? "unknown";
  const status = describePresence({ ...person, presence });
  const canMessage = chatId !== undefined || (personId !== undefined && startChat !== undefined);
  const callUrl = person?.callUrl;
  return (
    <header className="flex shrink-0 flex-col items-center px-7 pt-4 pb-5 text-center wrap-anywhere">
      <AvatarBadge
        initials={result.initials ?? ""}
        tint={result.tint}
        avatarUrl={result.avatarUrl ?? person?.avatarUrl}
        senderEmail={email}
        app={chatAppOf(result.source)}
        size="xl"
      />
      <h2 className="mt-3.5 line-clamp-3 text-[17px] leading-6 font-[650] text-ink">{title}</h2>
      {person?.role !== undefined && <p className="line-clamp-2 text-ink-muted">{person.role}</p>}
      {status !== undefined && <p className={presenceTextTone(presence)}>{status}</p>}
      {person?.statusText !== undefined && (
        <p className="line-clamp-2 text-ink-secondary">{person.statusText}</p>
      )}
      {email !== undefined && <p className="max-w-full truncate text-ink-muted">{email}</p>}
      <div className="mt-4 flex gap-1.5">
        {canMessage && (
          <ActionButton tone="soft" onClick={onOpen}>
            Message
          </ActionButton>
        )}
        {email !== undefined && startEmail !== undefined && (
          <ActionButton
            tone="soft"
            onClick={() => {
              onClose();
              startEmail(formatRecipient(title, email));
            }}
          >
            Email
          </ActionButton>
        )}
        {callUrl !== undefined && (
          <ActionButton
            tone="soft"
            onClick={() => {
              onClose();
              void openDesktopCall(callUrl, person?.callSignIn ?? "");
            }}
          >
            Call
          </ActionButton>
        )}
      </div>
    </header>
  );
}
