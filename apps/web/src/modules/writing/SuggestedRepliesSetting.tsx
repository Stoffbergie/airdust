import { useCallback, useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import { type ReplyWriterChoice, ReplyWriterId, type ReplyWritersView } from "@airdust/contracts";

import { SegmentedTabs } from "../../ui/controls/segmented-tabs.tsx";
import { SourceBrandIcon } from "../../ui/icons/source-brand-icon.tsx";
import { SettingGroup, SettingRow } from "../../ui/setting-row.tsx";
import { showFailure } from "../../window/notices.ts";
import { useWindowFocus } from "../../window/useWindowFocus.ts";
import { noteWriterChange } from "./editor/useSuggestedReply.ts";

const NAMES: Record<ReplyWriterId, string> = { claude: "Claude", codex: "Codex" };
const COMPANIES: Record<ReplyWriterId, string> = { claude: "Anthropic", codex: "OpenAI" };

const WHERE_IT_GOES =
  "When you open a chat that waits for your answer, its last 30 messages go to Anthropic (Claude) or OpenAI (Codex), under your own account.";

function describeWriters({ chosen, found }: ReplyWritersView): string {
  if (chosen !== "off") {
    const isReady = found.some(({ id, isSignedIn }) => id === chosen && isSignedIn);
    if (!isReady) {
      return `${NAMES[chosen]} is not installed or not signed in on this Mac. ${WHERE_IT_GOES}`;
    }
    return `When you open a chat that waits for your answer, its last 30 messages go from this Mac to ${COMPANIES[chosen]}, under your own ${NAMES[chosen]} account.`;
  }
  if (found.length === 0) return "Install Claude Code or Codex on this Mac to use this.";
  const signedOut = found.filter(({ isSignedIn }) => !isSignedIn).map(({ id }) => NAMES[id]);
  const signInHint =
    signedOut.length > 0 ? ` Sign in to ${signedOut.join(" and ")} in Terminal to use it.` : "";
  return `${WHERE_IT_GOES}${signInHint}`;
}

/** Who writes the reply that waits in the box of a chat. Nobody does until this is chosen. */
export function SuggestedRepliesSetting() {
  const [view, setView] = useState<ReplyWritersView>();
  /** Goes before what was looked up, which can be from just before the choice. */
  const [picked, setPicked] = useState<ReplyWriterChoice>();
  const chosen = picked ?? view?.chosen ?? "off";
  const isWindowActive = useWindowFocus();
  const look = useCallback(() => {
    void callDaemonRpc<ReplyWritersView>("replyWriters.get")
      .then(setView)
      .catch((err: unknown) => showFailure(err, "Could not look for Claude and Codex"));
  }, []);
  useEffect(() => {
    if (isWindowActive) look();
  }, [isWindowActive, look]);
  const choose = (choice: ReplyWriterChoice) => {
    setPicked(choice);
    void callDaemonRpc("replyWriters.choose", { choice })
      .then(noteWriterChange)
      .catch((err: unknown) => {
        setPicked(chosen);
        showFailure(err, "Could not change who writes suggested replies");
      });
  };
  const offered = ReplyWriterId.literals.filter(
    (id) => id === chosen || view?.found.some((one) => one.id === id && one.isSignedIn),
  );
  return (
    <SettingGroup
      heading="Suggested replies"
      note="A reply that waits in the box until you press Tab."
    >
      <SettingRow name="Written by" detail={view && describeWriters({ ...view, chosen })}>
        <SegmentedTabs<ReplyWriterChoice>
          ariaLabel="Suggested replies are written by"
          value={chosen}
          onChange={choose}
          options={[
            { value: "off", label: "Off" },
            ...offered.map((id) => ({
              value: id,
              label: NAMES[id],
              icon: <SourceBrandIcon kind={id} size={15} />,
            })),
          ]}
        />
      </SettingRow>
    </SettingGroup>
  );
}
