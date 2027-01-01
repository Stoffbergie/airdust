import type { ReactNode } from "react";

/** A part of the details under a quiet title, with what opens all of it at the right. */
export function DetailsSection(props: {
  readonly title: string;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section aria-label={props.title} className="flex flex-col gap-2">
      <div className="flex h-5 items-center justify-between gap-3 text-[13px] text-ink-muted">
        <h4 className="min-w-0 truncate font-normal">{props.title}</h4>
        {props.action}
      </div>
      {props.children}
    </section>
  );
}
