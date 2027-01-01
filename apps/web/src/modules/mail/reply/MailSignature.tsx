import { Icon } from "../../../ui/icons/icon.tsx";
import { IconTooltip } from "../../../ui/popups/icon-tooltip.tsx";
import { MailHtmlFrame } from "../message/MailHtmlFrame.tsx";
import type { LookedUpSignature, SignatureView } from "./mailSignature.ts";

function SignaturePreview({ signature }: { readonly signature: SignatureView | "failed" }) {
  if (signature === "failed") {
    return (
      <p className="mt-4 flex-1 text-[12.5px] leading-6 text-ink-muted">
        The signature could not be loaded.
      </p>
    );
  }
  return (
    <div inert className="min-w-0 flex-1 opacity-75">
      <MailHtmlFrame html={signature.html} title="Signature" />
    </div>
  );
}

/** The signature below the text of an unfinished mail, which can be left out of this one. */
export function MailSignature(props: {
  readonly signature: LookedUpSignature;
  readonly withSignature: boolean | undefined;
  readonly onChange: (withSignature: boolean) => void;
}) {
  if (!props.signature) return null;
  const isLeftOut = props.withSignature === false;
  const label = isLeftOut ? "Add signature" : "Leave out signature";
  return (
    <div className="flex items-start gap-2">
      {!isLeftOut && <SignaturePreview signature={props.signature} />}
      <IconTooltip label={label} disabled={isLeftOut}>
        <button
          type="button"
          aria-label={label}
          onClick={() => props.onChange(isLeftOut)}
          className={
            isLeftOut
              ? "mt-3 cursor-pointer text-[12.5px] text-ink-muted hover:text-ink"
              : "mt-4 inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] text-ink-muted hover:bg-surface-selected hover:text-ink"
          }
        >
          {isLeftOut ? label : <Icon name="x" size="small" />}
        </button>
      </IconTooltip>
    </div>
  );
}
