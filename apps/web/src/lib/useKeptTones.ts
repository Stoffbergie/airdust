import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { KeptToneView } from "@airdust/contracts";

import { showFailure } from "./notices.ts";

/** Reads what the person told an agent about how they talk to someone, and changes or clears it. */
export function useKeptTones(receivers: ReadonlyArray<string>, accountId?: string) {
  const asked = JSON.stringify(receivers);
  const [tones, setTones] = useState<ReadonlyArray<KeptToneView>>([]);
  useEffect(() => {
    let active = true;
    void callDaemonRpc<ReadonlyArray<KeptToneView>>("tones.find", {
      accountId,
      receivers: JSON.parse(asked),
    })
      .then((found) => {
        if (active) setTones(found);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [asked, accountId]);
  const change = async (tone: KeptToneView, words: string): Promise<boolean> => {
    try {
      await callDaemonRpc("tones.change", { ...tone, words });
      const isSame = (one: KeptToneView) =>
        one.accountId === tone.accountId && one.receiver === tone.receiver;
      const text = words.trim();
      setTones((kept) =>
        text === ""
          ? kept.filter((one) => !isSame(one))
          : kept.map((one) => (isSame(one) ? { ...one, words: text } : one)),
      );
      return true;
    } catch (err) {
      showFailure(err, "The tone could not be changed");
      return false;
    }
  };
  return { tones, change };
}
