import { useEffect, useState } from "react";

import type { CallPersonView } from "@airdust/contracts";

import { listSpeakingSounds } from "./liveCall.ts";

const READ_EVERY_MS = 300;

/** Who of the others in the call speaks right now. It only looks while the window can be seen. */
export function useSpeakers(others: ReadonlyArray<CallPersonView>): ReadonlySet<string> {
  const [sounds, setSounds] = useState("");
  useEffect(() => {
    let timer: number | undefined;
    const follow = () => {
      window.clearInterval(timer);
      if (document.hidden) return;
      timer = window.setInterval(() => setSounds(listSpeakingSounds().join()), READ_EVERY_MS);
    };
    follow();
    document.addEventListener("visibilitychange", follow);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", follow);
    };
  }, []);
  const heard = new Set(sounds === "" ? [] : sounds.split(",").map(Number));
  const isAlone = others.length === 1;
  const speakers = others.filter(
    ({ isMuted, soundIds }) =>
      !isMuted && heard.size > 0 && (isAlone || soundIds.some((id) => heard.has(id))),
  );
  return new Set(speakers.map(({ id }) => id));
}
