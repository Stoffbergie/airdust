import { Video } from "lucide-react";

import { openExternalLink } from "../../lib/desktopHost.ts";
import { ActionButton } from "./action-button.tsx";

/** Opens the video call of a meeting outside the app. */
export function JoinCallButton({ joinUrl }: { readonly joinUrl: string }) {
  return (
    <ActionButton tone="secondary" onClick={() => openExternalLink(joinUrl)}>
      <Video size={14} />
      Join
    </ActionButton>
  );
}
