import { useRef, useState } from "react";

import { Icon } from "../../../ui/icons/icon.tsx";
import type { AgentDraftDetailView } from "../../../workspace/workspaceTypes.ts";
import type { DraftPatch } from "./draftActions.ts";

type DraftRecipient = AgentDraftDetailView["toRecipients"][number];

/** Always writes the address out, whatever the name, so that a lookalike can be told apart. */
function RecipientLabel({ name, email }: DraftRecipient) {
  return (
    <span className="flex min-w-0 items-baseline gap-1">
      {name !== email && <bdi className="max-w-48 truncate font-medium text-ink">{name}</bdi>}
      <bdi className="min-w-0 [overflow-wrap:anywhere] text-ink-secondary">{email}</bdi>
    </span>
  );
}

function focusInput(input: HTMLInputElement | null): void {
  input?.focus();
}

function AddRecipientControl(props: {
  readonly inboxId: string;
  readonly onUpdateDraft: (patch: DraftPatch) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [newRecip, setNewRecip] = useState("");
  const buttonRef = useRef<HTMLButtonElement>(null);
  if (!adding) {
    return (
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setAdding(true)}
        className="inline-flex cursor-pointer items-center gap-0.5 rounded-full bg-soft px-2 py-0.5 text-[12px] text-ink-secondary hover:bg-soft-strong hover:text-ink"
      >
        <Icon name="plus" size="tiny" /> Add
      </button>
    );
  }
  return (
    <input
      ref={focusInput}
      type="text"
      aria-label="Add recipient email"
      value={newRecip}
      onChange={(event) => setNewRecip(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter" && newRecip.trim().length > 0) {
          event.preventDefault();
          props.onUpdateDraft({
            inboxId: props.inboxId,
            addToRecipient: { name: newRecip.trim(), email: newRecip.trim() },
          });
          setNewRecip("");
          setAdding(false);
        }
        if (event.key === "Escape") {
          setAdding(false);
          queueMicrotask(() => buttonRef.current?.focus());
        }
      }}
      placeholder="name@domain.co"
      className="w-44 rounded-full bg-soft px-2.5 py-0.5 text-[12.5px] text-ink outline-none"
    />
  );
}

/** Shows every recipient address on a mail draft, with the locked outbound account on the right. */
export function DraftRecipientsStrip(props: {
  readonly inboxId: string;
  readonly draft: AgentDraftDetailView;
  readonly isLocked: boolean;
  readonly onUpdateDraft: (patch: DraftPatch) => void;
}) {
  const { draft, isLocked } = props;
  return (
    <fieldset disabled={isLocked} className="contents">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-[var(--composer-divider)] px-4 py-2.5 text-[13px]">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <span className="text-ink-muted">{draft.kind === "event" ? "Invite" : "To"}</span>
          {draft.toRecipients.map((recip) => (
            <span
              key={recip.email}
              className="inline-flex min-w-0 items-center gap-1 rounded-full bg-soft py-0.5 pr-1.5 pl-2.5 text-[12.5px]"
            >
              <RecipientLabel {...recip} />
              {!isLocked && (
                <button
                  type="button"
                  aria-label={`Remove ${recip.name}`}
                  onClick={() =>
                    props.onUpdateDraft({ inboxId: props.inboxId, removeToEmail: recip.email })
                  }
                  className="cursor-pointer text-ink-secondary hover:text-ink"
                >
                  <Icon name="x" size="tiny" />
                </button>
              )}
            </span>
          ))}
          {draft.ccRecipients.length > 0 && <span className="ml-1 text-ink-muted">Cc</span>}
          {draft.ccRecipients.map((recip) => (
            <span
              key={recip.email}
              className="inline-flex min-w-0 rounded-full bg-soft px-2.5 py-0.5 text-[12.5px]"
            >
              <RecipientLabel {...recip} />
            </span>
          ))}
          {!isLocked && (
            <AddRecipientControl inboxId={props.inboxId} onUpdateDraft={props.onUpdateDraft} />
          )}
          {draft.parentContext?.isSenderOnly === true && (
            <span className="ml-1 text-[12.5px] text-ink-muted">
              Not downloaded, others unknown
            </span>
          )}
        </div>
        <span className="ml-auto max-w-[45%] shrink-0 truncate text-[12.5px] text-ink-muted">
          {draft.accountAddress !== "" && `from ${draft.accountAddress}`}
        </span>
      </div>
    </fieldset>
  );
}
