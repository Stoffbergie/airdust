import { type KeyboardEvent, type ReactNode, type RefObject, useRef } from "react";

import type { WrittenText } from "@airdust/contracts";

import { fileDropHandlers, type PickedFile } from "../lib/outgoingFiles.ts";
import { useKeptFocus } from "../lib/useKeptFocus.ts";
import type { AttachedFileItem } from "../lib/workspaceTypes.ts";
import { insertLine } from "../lib/writtenEditing.ts";
import { AttachedFilesRow } from "./AttachedFilesRow.tsx";
import { ComposerBar } from "./ComposerBar.tsx";
import { ComposerTextBox } from "./ComposerTextBox.tsx";

/** Which key sends: Enter in a chat, or Command or Control with Enter in a mail. */
export type SendKey = "enter" | "modifier-enter";

/** The files on the message, and how to add or remove some. */
export interface ComposerFiles {
  readonly attached: ReadonlyArray<AttachedFileItem>;
  readonly isAttaching: boolean;
  readonly onAttach: (files: ReadonlyArray<PickedFile>) => void;
  readonly onChange: (files: ReadonlyArray<AttachedFileItem>) => void;
}

export interface MessageComposerProps {
  readonly boxRef: RefObject<HTMLDivElement | null>;
  /** Changes when another message takes this one's place, whose text undo must not bring back. */
  readonly messageKey: string;
  readonly label: string;
  readonly placeholder: string;
  readonly written: WrittenText;
  readonly onChange: (written: WrittenText) => void;
  /** The account it goes out from. */
  readonly accountId: string | undefined;
  readonly sendKey: SendKey;
  readonly allowSend: boolean;
  readonly canSend: boolean;
  readonly onSend: () => void;
  readonly onEnableSend?: (() => void) | undefined;
  /** Left out where files cannot be sent. */
  readonly files?: ComposerFiles | undefined;
  /** Shown above the text, such as who gets it. */
  readonly top?: ReactNode;
  /** Shown under the text, such as a signature. */
  readonly below?: ReactNode;
}

function handleTextKey(event: KeyboardEvent, props: MessageComposerProps): void {
  if (event.nativeEvent.isComposing) return;
  const isMail = props.sendKey === "modifier-enter";
  if (event.key === "Escape" && isMail) props.boxRef.current?.blur();
  if (event.key !== "Enter") return;
  const sends = isMail ? event.metaKey || event.ctrlKey : !event.shiftKey;
  if (!sends && !event.shiftKey) return;
  event.preventDefault();
  if (!sends) insertLine();
  else if (!event.repeat) props.onSend();
}

/**
 * The box every message is written in: the text with its formatting, files, and the bar with the
 * send button. It keeps nothing itself. `LockedComposerBar` ties it to a saved reply or chat text.
 */
export function MessageComposer(props: MessageComposerProps) {
  const { boxRef, files } = props;
  const areaRef = useRef<HTMLDivElement>(null);
  useKeptFocus(areaRef, boxRef);
  return (
    <div
      ref={areaRef}
      className="@container overflow-hidden rounded-[16px] bg-[var(--composer-bg)] shadow-[0_0_0_1px_var(--composer-border),var(--shadow-chip)] transition-shadow focus-within:shadow-[0_0_0_1.5px_var(--color-ink-muted),var(--shadow-chip)]"
      {...(files !== undefined && fileDropHandlers(files.onAttach))}
    >
      {props.top}
      <div
        className="max-h-[240px] overflow-y-auto"
        onKeyDown={(event) => handleTextKey(event, props)}
      >
        <ComposerTextBox
          key={props.messageKey}
          takesFiles={files !== undefined}
          boxRef={boxRef}
          label={props.label}
          placeholder={props.placeholder}
          written={props.written}
          onChange={props.onChange}
          className="px-4 pt-2.5 pb-3"
        />
      </div>
      <div className="px-4 pb-3 empty:hidden">
        {props.below}
        {files !== undefined && (files.attached.length > 0 || files.isAttaching) && (
          <AttachedFilesRow
            files={files.attached}
            isAttaching={files.isAttaching}
            onChange={files.onChange}
          />
        )}
      </div>
      <ComposerBar
        boxRef={boxRef}
        allowSend={props.allowSend}
        canSend={props.canSend}
        accountId={props.accountId}
        onAttachFiles={files?.onAttach}
        onEnableSend={props.onEnableSend}
        onSend={props.onSend}
      />
    </div>
  );
}
