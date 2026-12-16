import type { DustMote } from "../data/siteContent.ts";

interface DustFieldProps {
  readonly width: number;
  readonly height: number;
  readonly motes: ReadonlyArray<DustMote>;
  readonly className: string;
  readonly blurId?: string;
  readonly blurDeviation?: number;
}

export function DustField({
  width,
  height,
  motes,
  className,
  blurId,
  blurDeviation = 2.4,
}: DustFieldProps) {
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${String(width)} ${String(height)}`}
      fill="none"
      className={className}
      aria-hidden="true"
    >
      {blurId !== undefined && (
        <defs>
          <filter id={blurId}>
            <feGaussianBlur stdDeviation={blurDeviation} />
          </filter>
        </defs>
      )}
      {motes.map((mote) => (
        <circle
          key={`${String(mote.cx)}-${String(mote.cy)}`}
          cx={mote.cx}
          cy={mote.cy}
          r={mote.r}
          fill={mote.fill}
          opacity={mote.opacity}
          filter={mote.blur && blurId !== undefined ? `url(#${blurId})` : undefined}
        />
      ))}
    </svg>
  );
}
