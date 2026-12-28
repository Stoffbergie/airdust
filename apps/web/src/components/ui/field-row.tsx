import type { ComponentProps, ReactNode } from "react";

/** A quiet icon at the left, then the fields, choices and chips that belong to it. */
export function FieldRow(props: { readonly icon: ReactNode; readonly children: ReactNode }) {
  return (
    <div className="grid shrink-0 grid-cols-[20px_minmax(0,1fr)] items-start gap-3.5">
      <span aria-hidden="true" className="mt-[9px] text-ink-muted">
        {props.icon}
      </span>
      <div className="flex min-h-9 min-w-0 flex-wrap items-center gap-1.5">{props.children}</div>
    </div>
  );
}

const FIELD_FILLS = {
  none: "bg-transparent px-1",
  soft: "rounded-[10px] bg-soft px-[13px] font-semibold tabular-nums hover:bg-soft-strong focus:bg-soft-strong",
};

/** Text typed in a `FieldRow`. It has no box; `soft` gives a date or a time the fill of a button. */
export function FieldInput({
  fill = "none",
  className = "min-w-[110px] flex-1",
  ...props
}: ComponentProps<"input"> & { readonly fill?: keyof typeof FIELD_FILLS }) {
  return (
    <input
      {...props}
      className={`h-9 border-0 text-[14px] text-ink outline-none placeholder:text-ink-muted ${FIELD_FILLS[fill]} ${className}`}
    />
  );
}
