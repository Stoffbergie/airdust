interface OverlapCueProps {
  readonly label: string;
  readonly compact?: boolean;
}

export function OverlapCue({ label, compact = false }: OverlapCueProps) {
  return (
    <span
      className={`inline-flex shrink-0 items-center font-medium text-overlap tabular-nums ${
        compact ? "text-[11px]" : "text-[12px]"
      }`}
    >
      <span>{label}</span>
    </span>
  );
}
