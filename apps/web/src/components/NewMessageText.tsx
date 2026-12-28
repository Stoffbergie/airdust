import { AlignLeft } from "lucide-react";
import type { RefObject } from "react";

import type { WrittenText } from "@airdust/contracts";

import { toDraftText } from "../lib/draftText.ts";
import type { LookedUpSignature } from "../lib/mailSignature.ts";
import type { SavedEmail } from "../lib/savedDrafts.ts";
import type { Mentions } from "../lib/useMentions.ts";
import { AttachedFilesRow } from "./AttachedFilesRow.tsx";
import { ComposerTextBox } from "./ComposerTextBox.tsx";
import { MailSignature } from "./MailSignature.tsx";

/** The text of a new mail, with its signature, the mail it passes on and its files. */
export function NewMessageText(props: {
  readonly boxRef: RefObject<HTMLDivElement | null>;
  readonly mentions: Mentions;
  readonly email: SavedEmail;
  readonly written: WrittenText;
  readonly accountId: string | undefined;
  readonly signature: LookedUpSignature;
  readonly isSending: boolean;
  readonly isAttaching: boolean;
  readonly onChange: (patch: Partial<SavedEmail>) => void;
}) {
  const { email, onChange } = props;
  return (
    <div className="mt-2 grid flex-1 grid-cols-[20px_minmax(0,1fr)] gap-3.5 px-[26px] pb-4">
      <span aria-hidden="true" className="mt-[9px] text-ink-muted">
        <AlignLeft size={18} strokeWidth={1.7} />
      </span>
      <div className="flex min-w-0 flex-col" onKeyDown={props.mentions.takeKey}>
        <ComposerTextBox
          takesFiles
          boxRef={props.boxRef}
          mentions={props.mentions}
          label="Message body"
          placeholder="Write something"
          written={props.written}
          accountId={props.accountId}
          isDisabled={props.isSending}
          onChange={(next) => {
            const { text: body, written } = toDraftText(next);
            onChange({ body, written });
          }}
          className="min-h-[120px] px-1 py-1.5"
        />
        <div className="px-1 empty:hidden">
          <MailSignature
            signature={props.signature}
            withSignature={email.withSignature}
            onChange={(withSignature) => onChange({ withSignature })}
          />
          {email.original !== undefined && (
            <blockquote className="mt-3 border-l border-hairline-strong pl-3 text-[12.5px] leading-[1.5] [overflow-wrap:anywhere] whitespace-pre-wrap text-ink-muted">
              {email.original.preview}
            </blockquote>
          )}
          <AttachedFilesRow
            files={email.attachments}
            isAttaching={props.isAttaching}
            onChange={(attachments) => onChange({ attachments })}
          />
        </div>
      </div>
    </div>
  );
}
