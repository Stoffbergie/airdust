import type { ChatButtonView } from "@airdust/contracts";

import { useCopied } from "../../../ui/behaviour/useCopied.ts";
import { ActionButton } from "../../../ui/controls/action-button.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import { IconTooltip } from "../../../ui/popups/icon-tooltip.tsx";
import { openLink } from "../../links/openLink.ts";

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
        <Icon name="open" size="small" />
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
        <Icon name="copy" size="small" />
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
              <Icon name="reply" size="small" />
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
