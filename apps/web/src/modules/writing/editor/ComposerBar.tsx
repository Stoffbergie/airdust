import { memo, type ReactNode, type RefObject } from "react";

import { Icon, type IconName } from "../../../ui/icons/icon.tsx";
import { IconTooltip } from "../../../ui/popups/icon-tooltip.tsx";
import {
  WhatsAppSetupLink,
  type WhatsAppSetupOffer,
} from "../../accounts/connect/WhatsAppSetupLink.tsx";
import type { PickedFile } from "../../files/outgoingFiles.ts";
import { useIsOffline } from "../../outbox/networkContext.ts";
import { isWhatsApp } from "../../whatsapp/whatsappSending.ts";
import { canUnderline } from "../drafts/draftText.ts";
import { ComposerAttachMenu } from "./ComposerAttachMenu.tsx";
import { ComposerEmojiTool } from "./ComposerEmojiTool.tsx";
import { ComposerLinkTool } from "./ComposerLinkTool.tsx";
import { ComposerMentionTool } from "./ComposerMentionTool.tsx";
import { ComposerTool } from "./ComposerTool.tsx";
import { useActiveFormats, useHasSelectedText } from "./useActiveFormats.ts";
import type { Mentions } from "./useMentions.ts";
import { type TextFormat, toggleFormat } from "./writtenEditing.ts";

const FORMAT_TOOLS: ReadonlyArray<{
  readonly format: TextFormat;
  readonly label: string;
  readonly icon: IconName;
  readonly shortcut?: string;
}> = [
  { format: "bold", label: "Bold", icon: "bold", shortcut: "⌘B" },
  { format: "italic", label: "Italic", icon: "italic", shortcut: "⌘I" },
  { format: "underline", label: "Underline", icon: "underline", shortcut: "⌘U" },
  { format: "list", label: "List", icon: "list" },
];

export interface ComposerBarProps {
  /** The text box the buttons work on. */
  readonly boxRef: RefObject<HTMLElement | null>;
  readonly mentions?: Mentions | undefined;
  readonly allowSend: boolean;
  readonly canSend: boolean;
  /** The account the message goes out from, whose files can be sent again. */
  readonly accountId: string | undefined;
  readonly isDisabled?: boolean | undefined;
  readonly setupOffer?: WhatsAppSetupOffer | undefined;
  readonly onAttachFiles?: ((files: ReadonlyArray<PickedFile>) => void) | undefined;
  readonly onEnableSend?: (() => void) | undefined;
  readonly onSend: () => void;
  /** Shows the formatting only while some text is selected. */
  readonly isBrief?: boolean | undefined;
  /** Shown in front of the send button, such as the account a mail goes out from. */
  readonly aside?: ReactNode;
  /** Replaces the send button when another set of actions belongs in its place. */
  readonly actions?: ReactNode;
}

/** Something to turn on before a message can go out, beside the send button. */
const OFFER =
  "mr-2 shrink-0 cursor-pointer text-[13px] font-medium text-ink-secondary hover:text-ink hover:underline @max-[420px]:order-first @max-[420px]:mb-1.5 @max-[420px]:w-full @max-[420px]:pl-2 @max-[420px]:text-left";

function sendButtonLabel(allowSend: boolean, isOffline: boolean): string {
  if (!allowSend) return "Keep without sending";
  return isOffline ? "Send when online" : "Send";
}
function SendButton(props: Pick<ComposerBarProps, "allowSend" | "canSend" | "onSend">) {
  const isOffline = useIsOffline();
  const label = sendButtonLabel(props.allowSend, isOffline);
  return (
    <IconTooltip label={label}>
      <button
        type="button"
        disabled={!props.canSend}
        onClick={props.onSend}
        aria-label={label}
        className="airdust-press inline-flex h-[34px] w-[34px] shrink-0 cursor-pointer items-center justify-center rounded-full bg-accent text-accent-fg enabled:hover:bg-accent-deep disabled:cursor-default disabled:bg-ink/9 disabled:text-ink-muted"
      >
        <Icon name="arrow-up" />
      </button>
    </IconTooltip>
  );
}

/** The formatting. While hidden it still follows the text, and opens the link that is clicked. */
const FormatTools = memo(function FormatTools({
  boxRef,
  accountId,
  isShown,
}: Pick<ComposerBarProps, "boxRef" | "accountId"> & { readonly isShown: boolean }) {
  const active = useActiveFormats(boxRef);
  const tools = FORMAT_TOOLS.filter(
    ({ format }) => format !== "underline" || canUnderline(accountId),
  );
  return (
    <span className={isShown ? "contents" : "hidden"}>
      <span
        aria-hidden="true"
        className="mx-1.5 h-[18px] w-px shrink-0 bg-hairline-strong @max-[300px]:hidden"
      />
      {tools.map(({ format, label, icon, shortcut }) => (
        <span
          key={format}
          className={`inline-flex ${format === "underline" ? "@max-[300px]:hidden" : ""}`}
        >
          <ComposerTool
            label={label}
            shortcut={shortcut}
            icon={icon}
            isActive={active[format]}
            aria-pressed={active[format]}
            onClick={() => toggleFormat(boxRef.current, format)}
          />
        </span>
      ))}
      <ComposerLinkTool boxRef={boxRef} />
    </span>
  );
});

/**
 * The bar under every message: files, emoji, people, formatting, links and send. Its box is a size
 * container.
 */
export function ComposerBar(props: ComposerBarProps) {
  const { boxRef, isDisabled = false, onAttachFiles, onEnableSend } = props;
  const hasSelection = useHasSelectedText(boxRef);
  return (
    <div
      role="toolbar"
      aria-label="Message tools"
      className="flex shrink-0 flex-wrap items-center gap-0.5 px-2 pb-2"
    >
      <fieldset disabled={isDisabled} className="contents">
        {onAttachFiles !== undefined && (
          <ComposerAttachMenu
            boxRef={boxRef}
            accountId={props.accountId}
            onAttach={onAttachFiles}
          />
        )}
        <ComposerEmojiTool boxRef={boxRef} accountId={props.accountId} />
        {props.mentions !== undefined && props.isBrief !== true && (
          <ComposerMentionTool mentions={props.mentions} />
        )}
        <FormatTools
          boxRef={boxRef}
          accountId={props.accountId}
          isShown={props.isBrief !== true || hasSelection}
        />
      </fieldset>
      <span className="flex-1" />
      {!props.allowSend && onEnableSend !== undefined && (
        <button type="button" onClick={onEnableSend} title="Sending is off" className={OFFER}>
          Turn on sending
        </button>
      )}
      {props.allowSend && isWhatsApp(props.accountId) && (
        <WhatsAppSetupLink {...props.setupOffer} className={OFFER} />
      )}
      {props.aside}
      {props.actions ?? <SendButton {...props} />}
    </div>
  );
}
