import type { ReactNode } from "react";

import { findCallApp } from "@airdust/shared/calendar/calendarLinks";

import { HeaderWords } from "../../ui/header-words.tsx";
import { SourceBrandIcon } from "../../ui/icons/source-brand-icon.tsx";

/** The bar over a call and over the page before it: which app it is in, its name and its buttons. */
export function CallHeader(props: {
  readonly title: string;
  readonly joinUrl: string | undefined;
  /** How the call goes, after its name. */
  readonly state?: ReactNode;
  readonly children: ReactNode;
}) {
  const { title, joinUrl } = props;
  return (
    <header className="airdust-drag-region flex h-[54px] shrink-0 items-center gap-2.5 border-b border-hairline pr-4 pl-6">
      <SourceBrandIcon kind={findCallApp(joinUrl) ?? "calendar"} size={18} />
      <h2 className="min-w-0 truncate text-[15px] font-[650] text-ink" title={title}>
        {title}
      </h2>
      {props.state}
      <HeaderWords level="window" page="call" />
      <span className="ml-auto inline-flex shrink-0 gap-1">{props.children}</span>
    </header>
  );
}
