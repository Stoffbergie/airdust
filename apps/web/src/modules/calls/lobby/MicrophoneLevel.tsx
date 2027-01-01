import { useCallback, useEffect, useRef } from "react";

import { SoundBars } from "./SoundBars.tsx";

function measure(analyser: AnalyserNode): number {
  const samples = new Uint8Array(analyser.fftSize);
  analyser.getByteTimeDomainData(samples);
  const peak = samples.reduce((loudest, sample) => Math.max(loudest, Math.abs(sample - 128)), 0);
  return Math.min(1, peak / 64);
}

/** Four bars that move with the voice, so the person sees that the microphone hears them. */
export function MicrophoneLevel({ stream }: { readonly stream: MediaStream }) {
  const analyserRef = useRef<AnalyserNode>(undefined);
  useEffect(() => {
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    context.createMediaStreamSource(stream).connect(analyser);
    analyserRef.current = analyser;
    return () => {
      analyserRef.current = undefined;
      void context.close();
    };
  }, [stream]);
  const readLoudness = useCallback(
    () => (analyserRef.current === undefined ? 0 : measure(analyserRef.current)),
    [],
  );
  return (
    <SoundBars
      readLoudness={readLoudness}
      className="absolute bottom-[24px] left-[18px] h-8 gap-[3px] rounded-full bg-[rgb(18_18_20/0.62)] px-2.5 py-1.5 backdrop-blur-[14px]"
      barClassName="w-[3px] bg-white"
    />
  );
}
