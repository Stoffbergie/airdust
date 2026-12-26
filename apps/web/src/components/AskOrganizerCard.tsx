// @effect-diagnostics cryptoRandomUUID:off
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";

import type { RsvpHorizonView } from "../lib/workspaceTypes.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

const APP_NAMES = { teams: "Teams message", slack: "Slack message", mail: "Mail" } as const;

interface AskOrganizerCardProps {
  readonly route: NonNullable<RsvpHorizonView["askRoute"]>;
  readonly organizerName: string;
  readonly question: string;
  readonly allowSend: boolean;
  /** Returns whether it was taken, so that a failed question stays to be tried again. */
  readonly onSend: (text: string, sendId: string) => Promise<boolean>;
  readonly onCancel: () => void;
}

/** Shows the question to the organiser, who gets it and from where. Only Send lets it go out. */
export function AskOrganizerCard(props: AskOrganizerCardProps) {
  const { route, allowSend, onCancel } = props;
  const [text, setText] = useState(props.question);
  const [isSending, setIsSending] = useState(false);
  const [sendId] = useState(() => crypto.randomUUID());
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const canSend = text.trim() !== "" && !isSending;

  useEffect(() => {
    const field = fieldRef.current;
    field?.focus();
    field?.setSelectionRange(field.value.length, field.value.length);
  }, []);

  const send = async () => {
    if (!canSend) return;
    setIsSending(true);
    const wasTaken = await props.onSend(text, sendId);
    if (!wasTaken) setIsSending(false);
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void send();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void send();
    }
  };

  return (
    <form
      onSubmit={onSubmit}
      aria-label={`Ask ${props.organizerName}`}
      className="mt-3 max-w-[560px] rounded-[14px] border border-hairline-strong bg-[var(--composer-bg)] p-3"
    >
      <p className="flex items-center gap-2 px-1 text-[13px] text-ink-muted">
        <SourceBrandIcon kind={route.app} size={15} />
        <span className="min-w-0 truncate">
          {APP_NAMES[route.app]} to {props.organizerName}, from {route.from}
        </span>
      </p>
      <textarea
        ref={fieldRef}
        aria-label="Your question"
        value={text}
        rows={3}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        className="mt-1.5 block w-full resize-none rounded-[8px] bg-transparent px-1 py-1 text-[14.5px] leading-[22px] text-ink outline-none"
      />
      <div className="mt-1.5 flex items-center justify-end gap-2">
        {!allowSend && (
          <span className="mr-auto px-1 text-[12.5px] text-ink-muted">
            Sending is off, so this is kept and not sent
          </span>
        )}
        <ActionButton tone="ghost" onClick={onCancel}>
          Cancel
        </ActionButton>
        <ActionButton type="submit" disabled={!canSend}>
          {allowSend ? "Send" : "Keep"}
        </ActionButton>
      </div>
    </form>
  );
}
