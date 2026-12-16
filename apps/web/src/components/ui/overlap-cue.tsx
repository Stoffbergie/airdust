import { Clock } from "lucide-react";

interface OverlapCueProps {
  readonly label: string;
  readonly compact?: boolean;
}

export function OverlapCue({ label, compact = false }: OverlapCueProps) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 font-medium text-overlap tabular-nums ${
        compact ? "text-[11px]" : "text-[12px]"
      }`}
    >
      <Clock size={compact ? 11 : 12} strokeWidth={2} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
