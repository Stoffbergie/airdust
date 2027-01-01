import type { ReactNode } from "react";

/** Words that are quoted, without a message to go to. */
export function ChatQuote({ children }: { readonly children: ReactNode }) {
  return (
    <blockquote className="border-l border-hairline-strong pl-3 text-[13px] leading-5 text-ink-secondary">
      {children}
    </blockquote>
  );
}
