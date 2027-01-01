import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";

import type { CallPersonView } from "@airdust/contracts";

import { readSound } from "../liveCall.ts";
import type { CallSound } from "./callSound.ts";

const READ_EVERY_MS = 100;
/** Someone goes on speaking through the short silences between words. */
const SPEAKS_ON_MS = 700;

export interface Speakers {
  readonly ids: ReadonlySet<string>;
  /** How loud someone is now, from 0 to 1. Reading it does not draw anything anew. */
  readonly readLoudness: (personId: string) => number;
}

function findLoudness(person: CallPersonView, sound: CallSound, isAlone: boolean): number {
  if (person.isMuted) return 0;
  if (person.isSelf) return sound.own;
  if (isAlone) return Math.max(0, ...sound.others.values());
  return Math.max(0, ...person.soundIds.map((id) => sound.others.get(id) ?? 0));
}

/** Who in the call speaks right now. It only looks while the window can be seen. */
export function useSpeakers(people: ReadonlyArray<CallPersonView>): Speakers {
  const [speaking, setSpeaking] = useState<ReadonlyArray<string>>([]);
  const loudnessRef = useRef<ReadonlyMap<string, number>>(new Map());
  const heardAtRef = useRef(new Map<string, number>());
  const take = useEffectEvent((sound: CallSound) => {
    const now = performance.now();
    const isAlone = people.filter(({ isSelf }) => !isSelf).length === 1;
    const levels = people.map(
      (person) => [person.id, findLoudness(person, sound, isAlone)] as const,
    );
    loudnessRef.current = new Map(levels);
    for (const [id, loudness] of levels) if (loudness > 0) heardAtRef.current.set(id, now);
    for (const { id, isMuted } of people) if (isMuted) heardAtRef.current.delete(id);
    const latest = people
      .filter(({ isMuted }) => !isMuted)
      .map(({ id }) => id)
      .filter((id) => now - (heardAtRef.current.get(id) ?? -SPEAKS_ON_MS) < SPEAKS_ON_MS);
    setSpeaking((before) => (before.join() === latest.join() ? before : latest));
  });
  useEffect(() => {
    let timer: number | undefined;
    let isReading = false;
    const read = async () => {
      if (isReading) return;
      isReading = true;
      const sound = await readSound().finally(() => {
        isReading = false;
      });
      if (!document.hidden) take(sound);
    };
    const follow = () => {
      window.clearInterval(timer);
      if (document.hidden) {
        setSpeaking([]);
        return;
      }
      timer = window.setInterval(() => void read(), READ_EVERY_MS);
    };
    follow();
    document.addEventListener("visibilitychange", follow);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", follow);
    };
  }, []);
  const readLoudness = useCallback((id: string) => loudnessRef.current.get(id) ?? 0, []);
  return { ids: new Set(speaking), readLoudness };
}
