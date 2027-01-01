import {
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";

import { ActionButton } from "../../../ui/controls/action-button.tsx";
import { SourceBrandIcon } from "../../../ui/icons/source-brand-icon.tsx";
import type { RsvpHorizonView } from "../../../workspace/workspaceTypes.ts";
import {
  chooseSignature,
  isSignatureKnown,
  useMailSignature,
} from "../../mail/reply/mailSignature.ts";
import { MailSignature } from "../../mail/reply/MailSignature.tsx";
import { ROUTE_NAMES } from "./meetingAsk.ts";
import type { MeetingDraft } from "./meetingDraft.ts";

interface AskOrganizerCardProps {
  readonly route: NonNullable<RsvpHorizonView["askRoute"]>;
  readonly organizerName: string;
  readonly draft: MeetingDraft;
  /** Puts the cursor in the text. Not wanted when it only comes back into view. */
  readonly takesFocus: boolean;
  readonly allowSend: boolean;
  /** What changed since this was written, when that is something. */
  readonly notice: ReactNode;
  /** Whether what changed must be settled before this can go out. */
  readonly isBlocked: boolean;
  readonly onUpdate: (patch: Pick<Partial<MeetingDraft>, "text" | "withSignature">) => void;
  readonly onSend: (withSignature: boolean | undefined) => Promise<void>;
  readonly onCancel: () => void;
}

/** Shows the question to the organiser, who gets it and from where. Only Send lets it go out. */
export function AskOrganizerCard(props: AskOrganizerCardProps) {
  const { route, draft, takesFocus, allowSend, isBlocked } = props;
  const { text, withSignature } = draft;
  const signature = useMailSignature(route.kind === "mail" ? route.id : undefined);
  const [isSending, setIsSending] = useState(false);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const isReady = text.trim() !== "" && isSignatureKnown(signature, withSignature);
  const canSend = isReady && !isSending && !isBlocked;
  const onUpdate: typeof props.onUpdate = (patch) => {
    if (!isSending) props.onUpdate(patch);
  };
  const onCancel = () => {
    if (!isSending) props.onCancel();
  };

  useEffect(() => {
    const field = fieldRef.current;
    if (!takesFocus) return;
    field?.focus();
    field?.setSelectionRange(field.value.length, field.value.length);
  }, [takesFocus]);

  const send = async () => {
    if (!canSend) return;
    setIsSending(true);
    try {
      await props.onSend(chooseSignature(signature, withSignature));
    } finally {
      setIsSending(false);
    }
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
      className="mt-3 max-w-[560px] rounded-[14px] bg-ink/4 p-3"
    >
      <p className="flex items-center gap-2 px-1 text-[13px] text-ink-muted">
        <SourceBrandIcon kind={route.kind} size={15} />
        <span className="min-w-0 truncate">
          {ROUTE_NAMES[route.kind]} to {props.organizerName}, from {route.from}
        </span>
      </p>
      <textarea
        ref={fieldRef}
        aria-label="Your question"
        value={text}
        readOnly={isSending}
        rows={3}
        onChange={(event) => onUpdate({ text: event.target.value })}
        onKeyDown={onKeyDown}
        className="mt-1.5 block w-full resize-none rounded-[8px] bg-transparent px-1 py-1 text-[14.5px] leading-[22px] text-ink outline-none"
      />
      <div className="px-1">
        <MailSignature
          signature={signature}
          withSignature={withSignature}
          onChange={(next) => onUpdate({ withSignature: next })}
        />
      </div>
      <div className="px-1 empty:hidden">{props.notice}</div>
      <div className="mt-1.5 flex items-center justify-end gap-2">
        {!allowSend && (
          <span className="mr-auto px-1 text-[12.5px] text-ink-muted">
            Sending is off, so this is kept and not sent
          </span>
        )}
        <ActionButton tone="ghost" disabled={isSending} onClick={onCancel}>
          Cancel
        </ActionButton>
        <ActionButton type="submit" disabled={!canSend}>
          {allowSend ? "Send" : "Keep"}
        </ActionButton>
      </div>
    </form>
  );
}
