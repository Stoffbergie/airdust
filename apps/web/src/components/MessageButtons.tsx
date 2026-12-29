import { Copy, CornerUpLeft, ExternalLink } from "lucide-react";

import type { ChatButtonView } from "@airdust/contracts";

import { openLink } from "../lib/openLink.ts";
import { useCopied } from "../lib/useCopied.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { IconTooltip } from "./ui/icon-tooltip.tsx";

function LinkButton({ label, target }: { readonly label: string; readonly target: string }) {
  return (
    <IconTooltip label={target}>
      <ActionButton
        tone="soft"
        size="sm"
        aria-description={target}
        onClick={() => openLink(target)}
      >
        {label}
        <ExternalLink size={13} strokeWidth={2} aria-hidden="true" />
      </ActionButton>
    </IconTooltip>
  );
}

function CallButton({ label, target }: { readonly label: string; readonly target: string }) {
  const { copy, resultLabel } = useCopied(target);
  return (
    <IconTooltip label={`Copy ${target}`}>
      <ActionButton
        tone="soft"
        size="sm"
        aria-description={`Copy ${target}`}
        onClick={() => void copy()}
      >
        <span aria-live="polite">{resultLabel ?? label}</span>
        <Copy size={13} strokeWidth={2} aria-hidden="true" />
      </ActionButton>
    </IconTooltip>
  );
}

/** The buttons under a message of a business. An answer waits in the box until the person sends it. */
export function MessageButtons(props: {
  readonly buttons: ReadonlyArray<ChatButtonView>;
  readonly onWriteText: ((text: string) => void) | undefined;
}) {
  const { buttons, onWriteText } = props;
  return (
    <div className="flex flex-wrap gap-1.5 pt-2 pb-1">
      {buttons.map((button) => {
        const { kind, label } = button;
        if (kind === "reply") {
          return (
            <ActionButton
              key={`${kind} ${label}`}
              tone="soft"
              size="sm"
              disabled={onWriteText === undefined}
              onClick={() => onWriteText?.(label)}
            >
              {label}
              <CornerUpLeft size={13} strokeWidth={2} aria-hidden="true" />
            </ActionButton>
          );
        }
        const { target } = button;
        const TargetButton = kind === "link" ? LinkButton : CallButton;
        return <TargetButton key={`${kind} ${label} ${target}`} label={label} target={target} />;
      })}
    </div>
  );
}
