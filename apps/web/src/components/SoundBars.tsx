// @effect-diagnostics globalTimers:off
import { useEffect, useRef } from "react";

const READS_PER_SECOND = 14;
const BARS = [
  { id: "first", share: 0.7 },
  { id: "second", share: 1 },
  { id: "third", share: 0.85 },
  { id: "fourth", share: 0.55 },
];

/** Four bars that move with a voice. `readLoudness` gives 0 for silent up to 1, and stays the same. */
export function SoundBars(props: {
  readonly readLoudness: () => number;
  readonly className: string;
  readonly barClassName: string;
}) {
  const { readLoudness, className, barClassName } = props;
  const barsRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const timer = setInterval(() => {
      const loudness = readLoudness();
      const bars = barsRef.current?.querySelectorAll<HTMLElement>("i") ?? [];
      for (const [index, bar] of [...bars].entries()) {
        const share = BARS[index]?.share ?? 1;
        bar.style.transform = `scaleY(${String(0.25 + 0.75 * loudness * share)})`;
      }
    }, 1000 / READS_PER_SECOND);
    return () => clearInterval(timer);
  }, [readLoudness]);
  return (
    <span ref={barsRef} aria-hidden="true" className={`flex items-center ${className}`}>
      {BARS.map((bar) => (
        <i
          key={bar.id}
          style={{ transform: "scaleY(0.25)" }}
          className={`h-full rounded-full transition-transform duration-100 ease-out motion-reduce:transition-none ${barClassName}`}
        />
      ))}
    </span>
  );
}
