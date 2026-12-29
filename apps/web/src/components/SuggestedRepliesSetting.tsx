import { useCallback, useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import { type ReplyWriterChoice, ReplyWriterId, type ReplyWritersView } from "@airdust/contracts";

import { noteWriterChange } from "../lib/useSuggestedReply.ts";
import { useWindowFocus } from "../lib/useWindowFocus.ts";
import { toastRpcError } from "../lib/workspaceActionHelpers.ts";
import { SegmentedTabs } from "./ui/segmented-tabs.tsx";
import { SettingGroup, SettingRow } from "./ui/setting-row.tsx";

const NAMES: Record<ReplyWriterId, string> = { claude: "Claude", codex: "Codex" };
const COMPANIES: Record<ReplyWriterId, string> = { claude: "Anthropic", codex: "OpenAI" };

function describeWriters(view: ReplyWritersView | undefined): string | undefined {
  if (view === undefined) return undefined;
  const { chosen, found } = view;
  if (chosen !== "off") {
    const isReady = found.some(({ id, isSignedIn }) => id === chosen && isSignedIn);
    if (!isReady) return `${NAMES[chosen]} is not installed or not signed in on this Mac.`;
    return `When you open a chat that waits for your answer, its last 30 messages go from this Mac to ${COMPANIES[chosen]}, under your own ${NAMES[chosen]} account.`;
  }
  if (found.length === 0) return "Install Claude Code or Codex on this Mac to use this.";
  const signedOut = found.filter(({ isSignedIn }) => !isSignedIn).map(({ id }) => NAMES[id]);
  const signInHint =
    signedOut.length > 0 ? ` Sign in to ${signedOut.join(" and ")} in Terminal to use it.` : "";
  return `When you open a chat that waits for your answer, its last 30 messages go to Anthropic (Claude) or OpenAI (Codex), under your own account.${signInHint}`;
}

/** Who writes the reply that waits in the box of a chat. Nobody does until this is chosen. */
export function SuggestedRepliesSetting() {
  const [view, setView] = useState<ReplyWritersView>();
  const isWindowActive = useWindowFocus();
  const look = useCallback(() => {
    void callDaemonRpc<ReplyWritersView>("replyWriters.get")
      .then(setView)
      .catch((err: unknown) => toastRpcError(err, "Could not look for Claude and Codex"));
  }, []);
  useEffect(() => {
    if (isWindowActive) look();
  }, [isWindowActive, look]);
  const choose = (chosen: ReplyWriterChoice) => {
    if (view === undefined) return;
    setView({ ...view, chosen });
    void callDaemonRpc("replyWriters.choose", { choice: chosen })
      .then(noteWriterChange)
      .catch((err: unknown) => {
        setView(view);
        look();
        toastRpcError(err, "Could not change who writes suggested replies");
      });
  };
  const offered = ReplyWriterId.literals.filter(
    (id) => id === view?.chosen || view?.found.some((one) => one.id === id && one.isSignedIn),
  );
  return (
    <SettingGroup heading="Suggested replies">
      <SettingRow name="Written by" detail={describeWriters(view)}>
        <SegmentedTabs<ReplyWriterChoice>
          ariaLabel="Suggested replies are written by"
          value={view?.chosen ?? "off"}
          onChange={choose}
          options={[
            { value: "off", label: "Off" },
            ...offered.map((id) => ({ value: id, label: NAMES[id] })),
          ]}
        />
      </SettingRow>
    </SettingGroup>
  );
}
