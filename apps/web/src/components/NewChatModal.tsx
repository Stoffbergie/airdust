import { AlignLeft, MessageCircle } from "lucide-react";
import { useId } from "react";

import type { NewChatChannelOption, NewChatTargetOption } from "@airdust/contracts";

import type { NewChatDestination } from "../lib/newChatInput.ts";
import { useNewChat } from "../lib/useNewChat.ts";
import type { StageChatMessageInput } from "../lib/workspaceChatActions.ts";
import type { ChatChannel, DirectMessageThread } from "../lib/workspaceTypes.ts";
import { NewChatRows } from "./NewChatRows.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { FieldRow } from "./ui/field-row.tsx";
import { OverlayShell } from "./ui/overlay-shell.tsx";
import { SoftChoices } from "./ui/soft-choices.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

type NewChatState = ReturnType<typeof useNewChat>;

function PromptHighlights(props: {
  readonly value: string;
  readonly marks: ReadonlyArray<readonly [number, number]>;
  readonly ghost: string;
}) {
  const parts: Array<{ readonly start: number; readonly text: string; readonly isMark: boolean }> =
    [];
  let offset = 0;
  for (const [start, end] of props.marks) {
    if (start < offset) continue;
    if (start > offset) {
      parts.push({ start: offset, text: props.value.slice(offset, start), isMark: false });
    }
    parts.push({ start, text: props.value.slice(start, end), isMark: true });
    offset = end;
  }
  if (offset < props.value.length) {
    parts.push({ start: offset, text: props.value.slice(offset), isMark: false });
  }
  return (
    <>
      {parts.map((part) =>
        part.isMark ? (
          <mark
            key={part.start}
            className="rounded-[5px] bg-[var(--prompt-mark)] text-transparent shadow-[0_0_0_2px_var(--prompt-mark)]"
          >
            {part.text}
          </mark>
        ) : (
          <span key={part.start}>{part.text}</span>
        ),
      )}
      {props.ghost.length > 0 && (
        <span className="text-[color-mix(in_oklab,var(--ink)_38%,transparent)]">{props.ghost}</span>
      )}
    </>
  );
}

function PromptHeader({
  state,
  listId,
}: {
  readonly state: NewChatState;
  readonly listId: string;
}) {
  const activeOptionId =
    state.activeIndex >= 0 && state.visibleChoices[state.activeIndex] !== undefined
      ? `${listId}-${String(state.activeIndex)}`
      : undefined;
  return (
    <div className="relative shrink-0">
      <div
        ref={state.mirrorRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden text-[27px] leading-[34px] font-[650] tracking-[-0.024em] whitespace-pre text-transparent"
      >
        <PromptHighlights
          value={state.prompt}
          marks={state.parsed.marks}
          ghost={state.parsed.ghost}
        />
      </div>
      <input
        ref={state.promptRef}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={state.visibleChoices.length > 0}
        aria-controls={listId}
        aria-activedescendant={activeOptionId}
        aria-label="People or a channel"
        value={state.prompt}
        placeholder={
          state.isPromptTouched ? "Ines, can you send the icons?" : "Who do you want to talk to?"
        }
        autoComplete="off"
        spellCheck={false}
        onPointerDown={() => state.setIsPromptTouched(true)}
        onBlur={() => state.setIsPromptTouched(false)}
        onScroll={(event) => state.onPromptScroll(event.currentTarget.scrollLeft)}
        onChange={(event) =>
          state.onPromptChange(event.currentTarget.value, event.currentTarget.selectionStart)
        }
        onSelect={(event) =>
          state.setCursorAtEnd(
            event.currentTarget.selectionStart === event.currentTarget.value.length,
          )
        }
        onKeyDown={state.onPromptKeyDown}
        className="relative block w-full border-0 bg-transparent p-0 text-[27px] leading-[34px] font-[650] tracking-[-0.024em] text-ink outline-none placeholder:text-[color-mix(in_oklab,var(--ink)_58%,transparent)] focus-visible:outline-none"
      />
    </div>
  );
}

function accountChoiceLabel(
  option: NewChatTargetOption,
  all: ReadonlyArray<NewChatTargetOption>,
): string {
  const sameSourceCount = all.filter((item) => item.source === option.source).length;
  if (sameSourceCount > 1) return option.workspaceName;
  return option.source === "teams" ? "Teams" : "Slack";
}

function FooterNotice(props: {
  readonly error: string | null;
  readonly destination: NewChatDestination;
  readonly allowSend: boolean;
  readonly needsSendingOn: boolean;
  readonly onEnableSend?: (() => void) | undefined;
  readonly onUseExisting: (channel: NewChatChannelOption) => void;
}) {
  if (props.error !== null) {
    return (
      <span role="alert" className="truncate text-[13px] text-danger">
        {props.error}
      </span>
    );
  }
  if (props.destination.kind === "people" && props.destination.sameConversation !== undefined) {
    const existing = props.destination.sameConversation;
    return (
      <>
        <span className="truncate">You already talk in {existing.name}</span>
        <ActionButton
          tone="soft"
          size="sm"
          className="h-8 px-[13px] text-[13px]"
          onClick={() => props.onUseExisting(existing)}
        >
          Use it
        </ActionButton>
      </>
    );
  }
  if (props.destination.kind === "mismatch") {
    return <span className="truncate">Pick people in the same workspace</span>;
  }
  if (props.destination.kind === "none") {
    return <span className="truncate">Nobody here by that name</span>;
  }
  if (!props.allowSend && props.needsSendingOn) {
    return (
      <>
        <span className="truncate">Sending is off</span>
        {props.onEnableSend !== undefined && (
          <ActionButton
            tone="soft"
            size="sm"
            className="h-8 px-[13px] text-[13px]"
            onClick={props.onEnableSend}
          >
            Turn on sending
          </ActionButton>
        )}
      </>
    );
  }
  return null;
}

function FirstMessageField({
  state,
  hasMessage,
}: {
  readonly state: NewChatState;
  readonly hasMessage: boolean;
}) {
  return (
    <FieldRow icon={<AlignLeft size={18} strokeWidth={1.9} />}>
      <textarea
        ref={state.messageRef}
        aria-label="First message"
        placeholder="Say something"
        value={state.messageText}
        onChange={(event) => state.onMessageChange(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") return;
          event.stopPropagation();
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            if (!event.repeat && hasMessage) void state.submit();
          }
        }}
        className="block h-9 w-full resize-none border-0 bg-transparent px-1 py-2 text-[14px] leading-5 text-ink outline-none placeholder:text-ink-muted focus-visible:outline-none"
      />
    </FieldRow>
  );
}

function submitButtonLabel(hasMessage: boolean, allowSend: boolean): string {
  if (!hasMessage) return "Open chat";
  return allowSend ? "Send" : "Keep without sending";
}

/** Starts a new 1:1 or group chat, or jumps to a channel, with an optional first message. */
export function NewChatModal(props: {
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  readonly allowSend: boolean;
  readonly onEnableSend?: (() => void) | undefined;
  readonly onSendChatMessage: (input: StageChatMessageInput) => Promise<boolean>;
  readonly onOpened: (channelId: string, sentMessage: boolean) => void;
  readonly onClose: () => void;
}) {
  const listId = useId();
  const state = useNewChat(props);
  const hasMessage = state.messageText.trim().length > 0;
  const submitLabel = submitButtonLabel(hasMessage, props.allowSend);
  return (
    <OverlayShell
      title="New chat"
      onClose={state.isSubmitting ? () => undefined : props.onClose}
      widthClass="w-[560px]"
      heightClass="h-[620px]"
      initialFocus={() => state.promptRef.current}
    >
      <div className="flex min-h-0 flex-1 flex-col px-[26px] pt-[26px] pb-5">
        <PromptHeader state={state} listId={listId} />
        <div className="mt-[22px] flex min-h-0 flex-1 flex-col gap-3.5 overflow-hidden">
          <NewChatRows
            listId={listId}
            choices={state.visibleChoices}
            pickedKeys={state.pickedKeys}
            activeIndex={state.activeIndex}
            hasFilter={state.parsed.filter.length > 0}
            hasViaRow={state.viaOptions.length >= 2}
            onHoverIndex={(index) => state.setActiveKey(state.visibleChoices[index]?.key ?? null)}
            onToggle={state.toggleChoice}
          />
          {state.viaOptions.length >= 2 && (
            <FieldRow icon={<MessageCircle size={18} strokeWidth={1.9} />}>
              <SoftChoices
                label="Workspace"
                value={state.activeAccountId}
                onChange={state.setChosenAccountId}
                options={state.viaOptions.map((option) => ({
                  id: option.accountId,
                  name: accountChoiceLabel(option, state.viaOptions),
                  picture: (
                    <SourceBrandIcon
                      kind={option.source}
                      size={18}
                      isBare={option.source === "slack"}
                    />
                  ),
                }))}
              />
            </FieldRow>
          )}
          <FirstMessageField state={state} hasMessage={hasMessage} />
        </div>
        <footer className="flex shrink-0 items-center justify-end gap-1.5 pt-3.5">
          <div
            aria-live="polite"
            className="flex min-w-0 flex-1 items-center gap-2.5 text-[13.5px] text-ink-muted"
          >
            <FooterNotice
              error={state.error}
              destination={state.destination}
              allowSend={props.allowSend}
              needsSendingOn={hasMessage || state.needsCreate}
              onEnableSend={props.onEnableSend}
              onUseExisting={state.useExisting}
            />
          </div>
          <ActionButton
            tone="ghost"
            size="lg"
            disabled={state.isSubmitting}
            onClick={props.onClose}
          >
            Cancel
          </ActionButton>
          <ActionButton
            tone="primary"
            size="lg"
            disabled={!state.canSubmit || state.isSubmitting}
            onClick={() => void state.submit()}
          >
            {submitLabel}
          </ActionButton>
        </footer>
      </div>
    </OverlayShell>
  );
}
