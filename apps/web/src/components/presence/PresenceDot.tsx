import type { OwnPresenceAccount } from "@airdust/contracts";

const TONES: Record<OwnPresenceAccount["shows"], string> = {
  online: "bg-[var(--ok)]",
  busy: "bg-danger",
  status: "bg-danger",
  outOfOffice: "bg-out-of-office",
  offline: "border-[1.5px] border-ink-faint",
};

/** The dot that others see beside the owner. The words next to it say the same. */
export function PresenceDot({ shows }: { readonly shows: OwnPresenceAccount["shows"] }) {
  return <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${TONES[shows]}`} />;
}
