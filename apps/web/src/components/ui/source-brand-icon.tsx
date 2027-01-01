import { Icon } from "./icon.tsx";
// @effect-diagnostics globalDate:off

type SourceBrandKind =
  | "mail"
  | "calendar"
  | "teams"
  | "slack"
  | "whatsapp"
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

function SlackMark() {
  return (
    <>
      <path
        d="M5.042 15.165a2.528 2.528 0 0 1-2.52 2.523A2.528 2.528 0 0 1 0 15.165a2.527 2.527 0 0 1 2.522-2.52h2.52v2.52zm1.271 0a2.527 2.527 0 0 1 2.521-2.52 2.527 2.527 0 0 1 2.521 2.52v6.313A2.528 2.528 0 0 1 8.834 24a2.528 2.528 0 0 1-2.521-2.522v-6.313z"
        fill="#E01E5A"
      />
      <path
        d="M8.834 5.042a2.528 2.528 0 0 1-2.521-2.52A2.528 2.528 0 0 1 8.834 0a2.528 2.528 0 0 1 2.521 2.522v2.52H8.834zm0 1.271a2.528 2.528 0 0 1 2.521 2.521 2.528 2.528 0 0 1-2.521 2.521H2.522A2.528 2.528 0 0 1 0 8.834a2.528 2.528 0 0 1 2.522-2.521h6.312z"
        fill="#36C5F0"
      />
      <path
        d="M18.956 8.834a2.528 2.528 0 0 1 2.522-2.521A2.528 2.528 0 0 1 24 8.834a2.528 2.528 0 0 1-2.522 2.521h-2.522V8.834zm-1.268 0a2.528 2.528 0 0 1-2.523 2.521 2.527 2.527 0 0 1-2.52-2.521V2.522A2.527 2.527 0 0 1 15.165 0a2.528 2.528 0 0 1 2.523 2.522v6.312z"
        fill="#2EB67D"
      />
      <path
        d="M15.165 18.956a2.528 2.528 0 0 1 2.523 2.522A2.528 2.528 0 0 1 15.165 24a2.527 2.527 0 0 1-2.52-2.522v-2.522h2.52zm0-1.268a2.527 2.527 0 0 1-2.52-2.523 2.526 2.526 0 0 1 2.52-2.52h6.313A2.527 2.527 0 0 1 24 15.165a2.528 2.528 0 0 1-2.522 2.523h-6.313z"
        fill="#ECB22E"
      />
    </>
  );
}

function SlackBrandIcon(props: { readonly size: number; readonly isBare: boolean }) {
  return (
    <svg
      width={props.size}
      height={props.size}
      viewBox={props.isBare ? "-1 -1 26 26" : "0 0 28 28"}
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      {props.isBare ? (
        <SlackMark />
      ) : (
        <>
          <rect
            x="1"
            y="1"
            width="26"
            height="26"
            rx="6.5"
            fill="var(--slack-tile)"
            stroke="var(--slack-tile-edge)"
          />
          <g transform="translate(5.5 5.5) scale(0.708)">
            <SlackMark />
          </g>
        </>
      )}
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
        fill="#C9362C"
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
      draggable={false}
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
    case "whatsapp":
      return <SvgAssetIcon src="/icons/whatsapp.svg" size={size} />;
    case "claude":
      return <SvgAssetIcon src="/icons/claude.svg" size={size} />;
    case "other":
      return (
        <span className="inline-flex shrink-0" style={{ width: size, height: size }}>
          <Icon name="agent" size="fit" />
        </span>
      );
    case "codex":
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 256 260"
          fill="currentColor"
          aria-hidden="true"
          className="shrink-0"
        >
          <path d="M239.184 106.203a64.72 64.72 0 0 0-5.576-53.103C219.452 28.459 191 15.784 163.213 21.74A65.586 65.586 0 0 0 52.096 45.22a64.72 64.72 0 0 0-43.23 31.36c-14.31 24.602-11.061 55.634 8.033 76.74a64.67 64.67 0 0 0 5.525 53.102c14.174 24.65 42.644 37.324 70.446 31.36a64.72 64.72 0 0 0 48.754 21.744c28.481.025 53.714-18.361 62.414-45.481a64.77 64.77 0 0 0 43.229-31.36c14.137-24.558 10.875-55.423-8.083-76.483m-97.56 136.338a48.4 48.4 0 0 1-31.105-11.255l1.535-.87l51.67-29.825a8.6 8.6 0 0 0 4.247-7.367v-72.85l21.845 12.636c.218.111.37.32.409.563v60.367c-.056 26.818-21.783 48.545-48.601 48.601M37.158 197.93a48.35 48.35 0 0 1-5.781-32.589l1.534.921l51.722 29.826a8.34 8.34 0 0 0 8.441 0l63.181-36.425v25.221a.87.87 0 0 1-.358.665l-52.335 30.184c-23.257 13.398-52.97 5.431-66.404-17.803M23.549 85.38a48.5 48.5 0 0 1 25.58-21.333v61.39a8.29 8.29 0 0 0 4.195 7.316l62.874 36.272l-21.845 12.636a.82.82 0 0 1-.767 0L41.353 151.53c-23.211-13.454-31.171-43.144-17.804-66.405zm179.466 41.695l-63.08-36.63L161.73 77.86a.82.82 0 0 1 .768 0l52.233 30.184a48.6 48.6 0 0 1-7.316 87.635v-61.391a8.54 8.54 0 0 0-4.4-7.213m21.742-32.69l-1.535-.922l-51.619-30.081a8.39 8.39 0 0 0-8.492 0L99.98 99.808V74.587a.72.72 0 0 1 .307-.665l52.233-30.133a48.652 48.652 0 0 1 72.236 50.391zM88.061 139.097l-21.845-12.585a.87.87 0 0 1-.41-.614V65.685a48.652 48.652 0 0 1 79.757-37.346l-1.535.87l-51.67 29.825a8.6 8.6 0 0 0-4.246 7.367zm11.868-25.58L128.067 97.3l28.188 16.218v32.434l-28.086 16.218l-28.188-16.218z" />
        </svg>
      );
  }
}
