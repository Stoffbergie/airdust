import { BellOff } from "lucide-react";
import type { ReactNode } from "react";

import type { ChatHeading } from "../lib/chatHeading.ts";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

const APP_NAME = { teams: "Microsoft Teams", slack: "Slack" };

/** Top line of a conversation: the app it is in, its name, and what can be done with it. */
export function ChatHeaderBar(props: {
  readonly heading: ChatHeading | undefined;
  /** While nothing of it comes into the inbox. */
  readonly isMuted: boolean;
  /** Buttons on the right. */
  readonly children: ReactNode;
}) {
  const { heading } = props;
  const place = heading && `${APP_NAME[heading.source]}, ${heading.workspaceName}`;
  return (
    <header className="flex h-[54px] shrink-0 items-center gap-2 border-b border-hairline pr-[18px] pl-6">
      {heading !== undefined && (
        <>
          <span role="img" aria-label={place} title={place} className="shrink-0">
            <SourceBrandIcon kind={heading.source} size={18} />
          </span>
          <h2 className="min-w-0 truncate text-[16px] leading-[22px] font-[650] tracking-[-0.012em] text-ink">
            {heading.name}
          </h2>
          {props.isMuted && (
            <span role="img" aria-label="Muted" title="Muted" className="shrink-0 text-ink-muted">
              <BellOff size={15} strokeWidth={1.75} />
            </span>
          )}
        </>
      )}
      <div className="ml-auto inline-flex shrink-0 items-center gap-1.5 pl-2">{props.children}</div>
    </header>
  );
}
