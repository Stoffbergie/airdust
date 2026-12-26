import { Video } from "lucide-react";

import { type LobbyCall, openCallLobby } from "../../lib/callLobby.ts";

interface JoinCallButtonProps {
  readonly call: LobbyCall;
  readonly label?: string | undefined;
  /** Filled once the call is about to start or runs. */
  readonly isDue?: boolean | undefined;
}

/** Opens the last look before the video call of a meeting. */
export function JoinCallButton({ call, label = "Join", isDue = false }: JoinCallButtonProps) {
  return (
    <button
      type="button"
      onClick={() => openCallLobby(call)}
      className={`airdust-press inline-flex h-[34px] shrink-0 cursor-pointer items-center gap-2 rounded-full px-4 text-[14px] font-semibold whitespace-nowrap ${
        isDue
          ? "bg-accent text-accent-fg hover:opacity-90"
          : "text-ink-secondary shadow-[inset_0_0_0_1px_var(--hairline-strong)] hover:bg-surface-hover hover:text-ink"
      }`}
    >
      <Video size={17} strokeWidth={1.7} aria-hidden="true" />
      {label}
    </button>
  );
}
