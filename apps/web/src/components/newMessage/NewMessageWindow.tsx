import { type KeyboardEvent, useLayoutEffect, useRef, useState } from "react";

import { hasWrittenAnything } from "../../lib/newMessage/draftRecipients.ts";
import type { Recipient } from "../../lib/newMessage/recipients.ts";
import { useMessageDraft } from "../../lib/newMessage/useMessageDraft.ts";
import type { useAirdustWorkspace } from "../../lib/useAirdustWorkspace.ts";
import type { NewMessage } from "../../lib/useOpenOverMail.ts";
import { OverlayShell } from "../ui/overlay-shell.tsx";
import { ChosenRecipients } from "./ChosenRecipients.tsx";
import { MessageAddress } from "./MessageAddress.tsx";
import { MessageWriter } from "./MessageWriter.tsx";
import { RecipientPicker } from "./RecipientPicker.tsx";
import { UnfinishedMessage } from "./UnfinishedMessage.tsx";
import { WayMenu } from "./WayMenu.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

/** Sends with Command and Enter from any line of a mail. */
function sendOnShortcut(event: KeyboardEvent, onSend: () => void): void {
  const isInPopover = !event.currentTarget.contains(event.target as Node);
  if (isInPopover || event.defaultPrevented || event.nativeEvent.isComposing) return;
  if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
  event.preventDefault();
  if (!event.repeat) onSend();
}

/** The line of a message that comes first: its subject while that is empty, else its text. */
function findFirstLine(
  subject: HTMLInputElement | null,
  box: HTMLDivElement | null,
): HTMLElement | null {
  return subject?.value === "" ? subject : box;
}

/**
 * The one window every new message starts in. It asks who it is for, and then only has what a
 * message to them needs. Closing it keeps what is unfinished.
 */
export function NewMessageWindow(props: {
  readonly ws: Workspace;
  readonly newMessage: NewMessage;
}) {
  const { ws, newMessage } = props;
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const subjectRef = useRef<HTMLInputElement>(null);
  const senderRef = useRef<HTMLButtonElement>(null);
  const message = useMessageDraft(ws, newMessage, senderRef);
  const { draft, people, way } = message;
  const [isAdding, setIsAdding] = useState(false);
  const isChoosing = way === undefined || isAdding;
  useLayoutEffect(() => {
    if (!isChoosing) findFirstLine(subjectRef.current, boxRef.current)?.focus();
  }, [isChoosing]);

  const goOnWriting = (added: ReadonlyArray<Recipient>) => {
    if (added.length > 0) message.add(added);
    setIsAdding(false);
  };
  const chosen = <ChosenRecipients people={people} onRemove={message.remove} />;
  const onDiscard = hasWrittenAnything(draft) ? message.discard : undefined;
  const canAddOthers = people.every(({ kind }) => kind === "person");
  const isDemo = ws.snapshot?.mode === "local-fixtures";
  return (
    <OverlayShell
      title="New message"
      align="top"
      isInstant
      widthClass="w-[620px]"
      initialFocus={() => inputRef.current ?? findFirstLine(subjectRef.current, boxRef.current)}
      onEscape={isAdding && way !== undefined ? () => goOnWriting([]) : undefined}
      onClose={message.close}
    >
      <div
        className="@container flex min-h-0 flex-1 flex-col"
        inert={message.isSending}
        onKeyDown={(event) => {
          if (!isChoosing && way.kind === "mail") sendOnShortcut(event, message.send);
        }}
      >
        {isChoosing ? (
          <RecipientPicker
            key={people.map(({ key }) => key).join()}
            recipients={message.listAddable()}
            everyone={message.everyone}
            takesAddresses={message.takesAddresses}
            clock={{ nowMs: ws.nowMs, useUtc: isDemo }}
            inputRef={inputRef}
            chosen={people.length > 0 ? chosen : undefined}
            isAdding={people.length > 0}
            below={
              people.length === 0 &&
              !hasWrittenAnything(draft) && <UnfinishedMessage onOpen={ws.openCompose} />
            }
            onPick={goOnWriting}
            onRemoveLast={() => {
              const last = people.at(-1);
              if (last !== undefined) message.remove(last);
            }}
            onType={message.askAgain}
            onDiscard={onDiscard}
            onClose={message.close}
          />
        ) : (
          <MessageWriter
            address={
              <MessageAddress
                chosen={chosen}
                link={way.kind === "mail" ? "by" : "in"}
                way={
                  <WayMenu
                    way={way}
                    ways={message.ways}
                    isForOne={people.length === 1}
                    boxRef={boxRef}
                    onChoose={message.chooseWay}
                  />
                }
                onAdd={canAddOthers ? () => setIsAdding(true) : undefined}
                onDiscard={onDiscard}
                onClose={message.close}
              />
            }
            message={message}
            contacts={ws.contacts}
            revision={ws.revision}
            boxRef={boxRef}
            subjectRef={subjectRef}
            senderRef={senderRef}
            onEnableSend={isDemo ? undefined : () => void ws.setSafetyMode({ allowSend: true })}
          />
        )}
      </div>
    </OverlayShell>
  );
}
