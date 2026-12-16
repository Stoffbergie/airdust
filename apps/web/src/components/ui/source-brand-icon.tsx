// @effect-diagnostics globalDate:off
interface SourceBrandIconProps {
  readonly kind: "calendar" | "teams" | "claude" | "codex";
  readonly size?: number;
  readonly dayNum?: string | undefined;
  readonly monthLabel?: string | undefined;
}

function CalendarDateIcon({
  size,
  dayNum,
  monthLabel,
}: {
  readonly size: number;
  readonly dayNum: string;
  readonly monthLabel: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect
        x="1"
        y="1"
        width="26"
        height="26"
        rx="6.5"
        fill="#FFFFFF"
        stroke="#E5E3DD"
        strokeWidth="1.2"
      />
      <path
        d="M1.6 7.5C1.6 4.2 4.2 1.6 7.5 1.6H20.5C23.8 1.6 26.4 4.2 26.4 7.5V9.5H1.6V7.5Z"
        fill="#E04A3F"
      />
      <text
        x="14"
        y="7.4"
        textAnchor="middle"
        fill="#FFFFFF"
        fontSize="5.4"
        fontWeight="700"
        fontFamily="-apple-system, BlinkMacSystemFont, sans-serif"
        letterSpacing="0.5"
      >
        {monthLabel}
      </text>
      <text
        x="14"
        y="22.4"
        textAnchor="middle"
        fill="#1A1A18"
        fontSize="12.5"
        fontWeight="700"
        fontFamily="-apple-system, BlinkMacSystemFont, sans-serif"
      >
        {dayNum}
      </text>
    </svg>
  );
}

const DEFAULT_MONTH_LABEL = new Date()
  .toLocaleString("en-US", { month: "short" })
  .toUpperCase()
  .slice(0, 3);

export function SourceBrandIcon({
  kind,
  size = 18,
  dayNum = "15",
  monthLabel = DEFAULT_MONTH_LABEL,
}: SourceBrandIconProps) {
  if (kind === "calendar") {
    if (dayNum === "15" && monthLabel === "DEC") {
      return (
        <img
          src="/icons/calendar.svg"
          alt=""
          width={size}
          height={size}
          style={{ width: size, height: size }}
          className="block shrink-0"
        />
      );
    }
    return <CalendarDateIcon size={size} dayNum={dayNum} monthLabel={monthLabel} />;
  }
  if (kind === "teams") {
    return (
      <img
        src="/icons/teams.svg"
        alt=""
        width={size}
        height={size}
        style={{ width: size, height: size }}
        className="block shrink-0"
      />
    );
  }
  if (kind === "claude") {
    return (
      <img
        src="/icons/claude.svg"
        alt=""
        width={size}
        height={size}
        style={{ width: size, height: size }}
        className="block shrink-0"
      />
    );
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.8" />
      <path
        d="M9 9.5L12 12L9 14.5M13 14.5H16"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
