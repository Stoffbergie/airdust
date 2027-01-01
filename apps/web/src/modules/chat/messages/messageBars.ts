import { createContext, startTransition, useEffect, useState } from "react";

/** Whether the messages of a conversation have their hover bars. */
export const MessageBarsContext = createContext(true);

/**
 * Adds the hover bars right after a conversation is on screen, so that it opens without waiting for
 * them. Leaving the conversation before that drops the work.
 */
export function useLaterMessageBars(): boolean {
  const [hasBars, setHasBars] = useState(false);
  useEffect(() => startTransition(() => setHasBars(true)), []);
  return hasBars;
}
