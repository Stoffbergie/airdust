// @effect-diagnostics globalDate:off
import { Bot } from "lucide-react";

type SourceBrandKind =
  | "mail"
  | "calendar"
  | "teams"
  | "slack"
  | "notes"
  | "reminders"
  | "claude"
  | "codex"
  | "other";

interface SourceBrandIconProps {
  readonly kind: SourceBrandKind;
  readonly size?: number;
  /** Leaves out the white tile, for a mark too small to carry one. */
  readonly isBare?: boolean;
  readonly dayNum?: string | undefined;
  readonly monthLabel?: string | undefined;
}

function AppleMailIcon({ size }: { readonly size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <defs>
        <linearGradient
          id="airdust-apple-mail-bg"
          x1="14"
          y1="1"
          x2="14"
          y2="27"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#2EA0FF" />
          <stop offset="1" stopColor="#1B6EF3" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="26" height="26" rx="6.5" fill="url(#airdust-apple-mail-bg)" />
      <rect x="5.5" y="7.5" width="17" height="13" rx="2" fill="#FFFFFF" />
      <path
        d="M6.2 8.4L14 14.4L21.8 8.4"
        stroke="#1E78F5"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SlackBrandIcon(props: { readonly size: number; readonly isBare: boolean }) {
  return (
    <svg
      width={props.size}
      height={props.size}
      viewBox={props.isBare ? "6 6 16 16" : "0 0 28 28"}
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      {!props.isBare && (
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
      )}
      <path
        d="M10.8 15.8a1.6 1.6 0 1 1-1.6-1.6h1.6v1.6zm.8 0a1.6 1.6 0 1 1 3.2 0v4a1.6 1.6 0 1 1-3.2 0v-4z"
        fill="#E01E5A"
      />
      <path
        d="M13.2 10.8a1.6 1.6 0 1 1 1.6-1.6v1.6h-1.6zm0 .8a1.6 1.6 0 1 1 0 3.2h-4a1.6 1.6 0 1 1 0-3.2h4z"
        fill="#36C5F0"
      />
      <path
        d="M17.2 12.2a1.6 1.6 0 1 1 1.6 1.6h-1.6v-1.6zm-.8 0a1.6 1.6 0 1 1-3.2 0v-4a1.6 1.6 0 1 1 3.2 0v4z"
        fill="#2EB67D"
      />
      <path
        d="M14.8 17.2a1.6 1.6 0 1 1-1.6 1.6v-1.6h1.6zm0-.8a1.6 1.6 0 1 1 0-3.2h4a1.6 1.6 0 1 1 0 3.2h-4z"
        fill="#ECB22E"
      />
    </svg>
  );
}

function AppleNotesIcon({ size }: { readonly size: number }) {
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
        d="M1.6 7.2C1.6 4.1 4.1 1.6 7.2 1.6H20.8C23.9 1.6 26.4 4.1 26.4 7.2V9H1.6V7.2Z"
        fill="#F5C33B"
      />
      <path
        d="M5.5 13.5H22.5M5.5 17.5H22.5M5.5 21.5H17.5"
        stroke="#D5D2CA"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

function AppleRemindersIcon({ size }: { readonly size: number }) {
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
      <circle cx="7.5" cy="9" r="2" fill="#2563EB" />
      <circle cx="7.5" cy="14" r="2" fill="#E04A3F" />
      <circle cx="7.5" cy="19" r="2" fill="#F59E0B" />
      <path
        d="M12 9H21.5M12 14H21.5M12 19H21.5"
        stroke="#B7B3AA"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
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

function SvgAssetIcon({ src, size }: { readonly src: string; readonly size: number }) {
  return (
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className="block shrink-0"
    />
  );
}

/** Renders authentic source and agent brand icons across Settings, onboarding, and setup modals. */
export function SourceBrandIcon({
  kind,
  size = 18,
  isBare = false,
  dayNum = "15",
  monthLabel = DEFAULT_MONTH_LABEL,
}: SourceBrandIconProps) {
  switch (kind) {
    case "mail":
      return <AppleMailIcon size={size} />;
    case "slack":
      return <SlackBrandIcon size={size} isBare={isBare} />;
    case "notes":
      return <AppleNotesIcon size={size} />;
    case "reminders":
      return <AppleRemindersIcon size={size} />;
    case "calendar":
      if (dayNum === "15" && monthLabel === "DEC") {
        return <SvgAssetIcon src="/icons/calendar.svg" size={size} />;
      }
      return <CalendarDateIcon size={size} dayNum={dayNum} monthLabel={monthLabel} />;
    case "teams":
      return <SvgAssetIcon src="/icons/teams.svg" size={size} />;
    case "claude":
      return <SvgAssetIcon src="/icons/claude.svg" size={size} />;
    case "other":
      return <Bot size={size} strokeWidth={1.85} className="shrink-0" aria-hidden="true" />;
    case "codex":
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
}
