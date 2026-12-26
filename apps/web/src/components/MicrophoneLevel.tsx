// @effect-diagnostics globalTimers:off
import { useEffect, useRef } from "react";

const READS_PER_SECOND = 14;
const BARS = [
  { id: "first", share: 0.7 },
  { id: "second", share: 1 },
  { id: "third", share: 0.85 },
  { id: "fourth", share: 0.55 },
];

function readLoudness(analyser: AnalyserNode, samples: Uint8Array<ArrayBuffer>): number {
  analyser.getByteTimeDomainData(samples);
  const peak = samples.reduce((loudest, sample) => Math.max(loudest, Math.abs(sample - 128)), 0);
  return Math.min(1, peak / 64);
}

/** Four bars that move with the voice, so the person sees that the microphone hears them. */
export function MicrophoneLevel({ stream }: { readonly stream: MediaStream }) {
  const barsRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    const timer = setInterval(() => {
      const loudness = readLoudness(analyser, samples);
      const bars = barsRef.current?.querySelectorAll<HTMLElement>("i") ?? [];
      for (const [index, bar] of [...bars].entries()) {
        const share = BARS[index]?.share ?? 1;
        bar.style.transform = `scaleY(${String(0.25 + 0.75 * loudness * share)})`;
      }
    }, 1000 / READS_PER_SECOND);
    return () => {
      clearInterval(timer);
      void context.close();
    };
  }, [stream]);
  return (
    <span
      ref={barsRef}
      aria-hidden="true"
      className="absolute bottom-[24px] left-[18px] flex h-8 items-center gap-[3px] rounded-full bg-[rgb(18_18_20/0.62)] px-2.5 py-1.5 backdrop-blur-[14px]"
    >
      {BARS.map((bar) => (
        <i
          key={bar.id}
          style={{ transform: "scaleY(0.25)" }}
          className="h-full w-[3px] rounded-full bg-white transition-transform duration-100 ease-out motion-reduce:transition-none"
        />
      ))}
    </span>
  );
}
