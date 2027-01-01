import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import type { EmojiChoice } from "./emojiChoices.ts";

type IsOffered = (choice: EmojiChoice) => boolean;

const offerAll: IsOffered = () => true;
let offeredInTeams: IsOffered | undefined;

async function readTeamsChoices(): Promise<IsOffered> {
  const known = new Set(
    await callDaemonRpc<ReadonlyArray<string>>("chat.listTeamsReactionEmoji", {}),
  );
  offeredInTeams = ({ text, ownerId }) =>
    ownerId !== undefined || known.has(text.replaceAll("\uFE0F", ""));
  return offeredInTeams;
}

/** Tells which emoji can be a reaction in an account, once that is known. Slack takes them all. */
export function useReactionChoices(accountId: string | undefined): IsOffered | undefined {
  const isInTeams = accountId?.startsWith("teams:") === true;
  const [offered, setOffered] = useState(() => offeredInTeams);
  useEffect(() => {
    if (!isInTeams || offeredInTeams !== undefined) return undefined;
    let isCurrent = true;
    void readTeamsChoices()
      .catch(() => offerAll)
      .then((found) => {
        if (isCurrent) setOffered(() => found);
      });
    return () => {
      isCurrent = false;
    };
  }, [isInTeams]);
  return isInTeams ? offered : offerAll;
}
