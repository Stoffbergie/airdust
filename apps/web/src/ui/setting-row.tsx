import type { ReactNode } from "react";

/** A plain name at the left, a switch, choice or button at the right, and a hairline below. */
export function SettingRow(props: {
  readonly name: string;
  /** Quiet text beside the name, like an address or a number. */
  readonly note?: string | undefined;
  /** Wrapped text under the name, for copy that should never be cut off. */
  readonly detail?: string | undefined;
  readonly icon?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <div className="flex min-h-[49px] flex-wrap items-center gap-x-3 gap-y-2 border-b border-hairline px-4 py-2 text-[14.5px] leading-5 last:border-b-0">
      {props.icon !== undefined && (
        <span className="flex w-5 shrink-0 items-center justify-center text-ink-muted">
          {props.icon}
        </span>
      )}
      <span className="min-w-0 flex-[1_1_96px]">
        <span className="flex items-center gap-3">
          <span className="min-w-0 font-medium text-ink">{props.name}</span>
          {props.note !== undefined && (
            <span className="min-w-0 shrink-[2] truncate text-[13.5px] text-ink-muted tabular-nums">
              {props.note}
            </span>
          )}
        </span>
        {props.detail !== undefined && (
          <span className="mt-px block text-[13px] leading-[18px] break-words text-ink-muted tabular-nums">
            {props.detail}
          </span>
        )}
      </span>
      {props.children}
    </div>
  );
}

/** The name above rows or pictures that belong together, with a line under it when they need one. */
export function SettingSection(props: {
  readonly heading?: string | undefined;
  /** For what the names of the rows do not say. */
  readonly note?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <section className="mb-[26px] last:mb-0">
      {props.heading !== undefined && (
        <h3 className="text-[14.5px] leading-5 font-[650] text-ink">{props.heading}</h3>
      )}
      {props.note !== undefined && (
        <p className="mt-0.5 text-[13px] leading-[18px] text-ink-muted">{props.note}</p>
      )}
      <div className={props.heading === undefined ? undefined : "mt-2.5"}>{props.children}</div>
    </section>
  );
}

/** Rows that belong together on one soft fill. */
export function SettingGroup(props: {
  readonly heading?: string | undefined;
  readonly note?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <SettingSection heading={props.heading} note={props.note}>
      <div className="[scrollbar-width:none] overflow-x-auto rounded-[14px] bg-ink/4">
        {props.children}
      </div>
    </SettingSection>
  );
}
