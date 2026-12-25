import type { ReactNode } from "react";

import { openExternalLink } from "../lib/desktopHost.ts";

/** How text that leads somewhere looks inside a message. */
export const MESSAGE_LINK =
  "cursor-pointer underline decoration-hairline-strong underline-offset-[3px] hover:decoration-ink";

/** A link in a message, opened in the browser. */
export function ExternalLink(props: {
  readonly href: string;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <a
      href={props.href}
      title={props.href}
      onClick={(event) => {
        event.preventDefault();
        openExternalLink(props.href);
      }}
      className={`${MESSAGE_LINK} ${props.className ?? ""}`}
    >
      {props.children}
    </a>
  );
}
