import { useEffect, useState } from "react";

/** Pure reactive clock tick (updates every 60s) so render functions never call Date.now() directly. */
export function useNowMillis(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}
