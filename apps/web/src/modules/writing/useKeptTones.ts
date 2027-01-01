import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { KeptToneView } from "@airdust/contracts";

import { showFailure } from "../../window/notices.ts";

/** To whom the tones are, and what else they depend on. */
export interface ToneQuestion {
  /** The chat, or the mail addresses. */
  readonly receivers: ReadonlyArray<string>;
  /** The mail account that writes to these addresses. */
  readonly accountId?: string;
}

interface FoundTones {
  readonly revision: number;
  readonly asked: string;
  readonly tones: ReadonlyArray<KeptToneView>;
}

const NO_TONES: ReadonlyArray<KeptToneView> = [];

/**
 * Reads what the person told an agent about how they talk to someone, and changes or clears it.
 * Reads it again with every `revision` of the workspace.
 */
export function useKeptTones({ receivers, accountId }: ToneQuestion, revision: number) {
  const asked = JSON.stringify({ receivers, accountId });
  const [found, setFound] = useState<FoundTones>({ revision, asked, tones: NO_TONES });
  useEffect(() => {
    let active = true;
    void callDaemonRpc<ReadonlyArray<KeptToneView>>("tones.find", JSON.parse(asked))
      .then((tones) => {
        if (active) setFound({ revision, asked, tones });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [asked, revision]);
  const tones = found.asked === asked ? found.tones : NO_TONES;
  const change = async (tone: KeptToneView, words: string): Promise<boolean> => {
    try {
      await callDaemonRpc("tones.change", { ...tone, words });
      const isSame = (one: KeptToneView) =>
        one.accountId === tone.accountId && one.receiver === tone.receiver;
      const text = words.trim();
      setFound((before) => ({
        ...before,
        tones:
          text === ""
            ? before.tones.filter((one) => !isSame(one))
            : before.tones.map((one) => (isSame(one) ? { ...one, words: text } : one)),
      }));
      return true;
    } catch (err) {
      showFailure(err, "The tone could not be changed");
      return false;
    }
  };
  return { tones, change };
}
