import type { ReactNode } from "react";

import { addWhatsAppShortcut, useWhatsAppSending } from "../lib/whatsappSending.ts";

/** Offers to set up sending with WhatsApp, for as long as that was not done on this Mac. */
export function WhatsAppSetupLink({
  className,
  otherwise = null,
}: {
  readonly className: string;
  /** Shown in its place when there is nothing to set up. */
  readonly otherwise?: ReactNode;
}) {
  const { view, isAdding, hasFailed } = useWhatsAppSending();
  if (view === undefined || view.hasShortcut) return otherwise;
  if (isAdding) return <span className={className}>Choose Add Shortcut</span>;
  return (
    <button type="button" onClick={() => void addWhatsAppShortcut()} className={className}>
      {hasFailed ? "Set-up failed. Try again" : "Set up sending"}
    </button>
  );
}
