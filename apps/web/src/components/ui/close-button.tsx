import { X } from "lucide-react";

/** The X of a dialog. It has no tooltip, because Escape would close that first and not the dialog. */
export function CloseButton(props: { readonly label: string; readonly onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={props.label}
      onClick={props.onClick}
      className="airdust-press inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-[10px] text-[var(--toolbar-icon)] hover:bg-soft hover:text-ink"
    >
      <X size={16} strokeWidth={1.9} aria-hidden="true" />
    </button>
  );
}
