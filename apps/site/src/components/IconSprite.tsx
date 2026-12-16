export type SpriteIconId =
  | "github"
  | "download"
  | "claude"
  | "calendar"
  | "teams"
  | "briefcase"
  | "user"
  | "pen"
  | "doc"
  | "send"
  | "plus"
  | "touchid"
  | "lock"
  | "list"
  | "code"
  | "link"
  | "paperclip";

interface StrokePathIcon {
  readonly id: SpriteIconId;
  readonly strokeWidth: number;
  readonly d: string;
  readonly lineJoin?: "round";
}

const STROKE_PATH_ICONS: ReadonlyArray<StrokePathIcon> = [
  {
    id: "download",
    strokeWidth: 2.2,
    lineJoin: "round",
    d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3",
  },
  {
    id: "pen",
    strokeWidth: 2,
    lineJoin: "round",
    d: "M12 20h9M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z",
  },
  {
    id: "doc",
    strokeWidth: 1.9,
    lineJoin: "round",
    d: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8ZM14 2v6h6",
  },
  {
    id: "send",
    strokeWidth: 2.1,
    lineJoin: "round",
    d: "m22 2-7 20-4-9-9-4ZM22 2 11 13",
  },
  { id: "plus", strokeWidth: 2, d: "M12 5v14M5 12h14" },
  {
    id: "touchid",
    strokeWidth: 1.9,
    d: "M12 3a9 9 0 0 1 9 9M3 12a9 9 0 0 1 9-9M7.5 12a4.5 4.5 0 0 1 9 0c0 3.5-1 6-2.5 8.5M12 12v6",
  },
  { id: "list", strokeWidth: 2, d: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" },
  { id: "code", strokeWidth: 2, lineJoin: "round", d: "m16 18 6-6-6-6M8 6l-6 6 6 6" },
  {
    id: "link",
    strokeWidth: 2,
    lineJoin: "round",
    d: "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
  },
  {
    id: "paperclip",
    strokeWidth: 2,
    lineJoin: "round",
    d: "m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48",
  },
];

function SpriteDefs() {
  return (
    <defs>
      <clipPath id="ico-cal-sq">
        <rect x="24" y="24" width="464" height="464" rx="108" ry="108" />
      </clipPath>
      <linearGradient id="ico-cal-bg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#FFFFFF" />
        <stop offset="100%" stopColor="#F2F2F5" />
      </linearGradient>
      <linearGradient id="ico-cal-red" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#FF453A" />
        <stop offset="100%" stopColor="#E5281E" />
      </linearGradient>
      <linearGradient id="ico-tm-a" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#8c75ff" />
        <stop offset="100%" stopColor="#3c2cb8" />
      </linearGradient>
      <linearGradient id="ico-tm-b" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#85c2ff" />
        <stop offset="100%" stopColor="#6459fe" />
      </linearGradient>
      <linearGradient id="ico-tm-k" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#688eff" />
        <stop offset="100%" stopColor="#230f94" />
      </linearGradient>
    </defs>
  );
}

function BrandAppSymbols() {
  return (
    <>
      <symbol id="ico-github" viewBox="0 0 24 24">
        <path
          fill="currentColor"
          d="M12 .297c-6.63 0-12 5.373-12 12c0 5.303 3.438 9.8 8.205 11.385c.6.113.82-.258.82-.577c0-.285-.01-1.04-.015-2.04c-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729c1.205.084 1.838 1.236 1.838 1.236c1.07 1.835 2.809 1.305 3.495.998c.108-.776.417-1.305.76-1.605c-2.665-.3-5.466-1.332-5.466-5.93c0-1.31.465-2.38 1.235-3.22c-.135-.303-.54-1.523.105-3.176c0 0 1.005-.322 3.3 1.23c.96-.267 1.98-.399 3-.405c1.02.006 2.04.138 3 .405c2.28-1.552 3.285-1.23 3.285-1.23c.645 1.653.24 2.873.12 3.176c.765.84 1.23 1.91 1.23 3.22c0 4.61-2.805 5.625-5.475 5.92c.42.36.81 1.096.81 2.22c0 1.606-.015 2.896-.015 3.286c0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"
        />
      </symbol>

      <symbol id="ico-claude" viewBox="0 0 256 257">
        <path
          fill="#d97757"
          d="m50.228 170.321l50.357-28.257l.843-2.463l-.843-1.361h-2.462l-8.426-.518l-28.775-.778l-24.952-1.037l-24.175-1.296l-6.092-1.297L0 125.796l.583-3.759l5.12-3.434l7.324.648l16.202 1.101l24.304 1.685l17.629 1.037l26.118 2.722h4.148l.583-1.685l-1.426-1.037l-1.101-1.037l-25.147-17.045l-27.22-18.017l-14.258-10.37l-7.713-5.25l-3.888-4.925l-1.685-10.758l7-7.713l9.397.649l2.398.648l9.527 7.323l20.35 15.75L94.817 91.9l3.889 3.24l1.555-1.102l.195-.777l-1.75-2.917l-14.453-26.118l-15.425-26.572l-6.87-11.018l-1.814-6.61c-.648-2.723-1.102-4.991-1.102-7.778l7.972-10.823L71.42 0l10.63 1.426l4.472 3.888l6.61 15.101l10.694 23.786l16.591 32.34l4.861 9.592l2.592 8.879l.973 2.722h1.685v-1.556l1.36-18.211l2.528-22.36l2.463-28.776l.843-8.1l4.018-9.722l7.971-5.25l6.222 2.981l5.12 7.324l-.713 4.73l-3.046 19.768l-5.962 30.98l-3.889 20.739h2.268l2.593-2.593l10.499-13.934l17.628-22.036l7.778-8.749l9.073-9.657l5.833-4.601h11.018l8.1 12.055l-3.628 12.443l-11.342 14.388l-9.398 12.184l-13.48 18.147l-8.426 14.518l.778 1.166l2.01-.194l30.46-6.481l16.462-2.982l19.637-3.37l8.88 4.148l.971 4.213l-3.5 8.62l-20.998 5.184l-24.628 4.926l-36.682 8.685l-.454.324l.519.648l16.526 1.555l7.065.389h17.304l32.21 2.398l8.426 5.574l5.055 6.805l-.843 5.184l-12.962 6.611l-17.498-4.148l-40.83-9.721l-14-3.5h-1.944v1.167l11.666 11.406l21.387 19.314l26.767 24.887l1.36 6.157l-3.434 4.86l-3.63-.518l-23.526-17.693l-9.073-7.972l-20.545-17.304h-1.36v1.814l4.73 6.935l25.017 37.59l1.296 11.536l-1.814 3.76l-6.481 2.268l-7.13-1.297l-14.647-20.544l-15.1-23.138l-12.185-20.739l-1.49.843l-7.194 77.448l-3.37 3.953l-7.778 2.981l-6.48-4.925l-3.436-7.972l3.435-15.749l4.148-20.544l3.37-16.333l3.046-20.285l1.815-6.74l-.13-.454l-1.49.194l-15.295 20.999l-23.267 31.433l-18.406 19.702l-4.407 1.75l-7.648-3.954l.713-7.064l4.277-6.286l25.47-32.405l15.36-20.092l9.917-11.6l-.065-1.686h-.583L44.07 198.125l-12.055 1.555l-5.185-4.86l.648-7.972l2.463-2.593l20.35-13.999z"
        />
      </symbol>

      <symbol id="ico-calendar" viewBox="0 0 512 512">
        <g clipPath="url(#ico-cal-sq)">
          <rect x="24" y="24" width="464" height="464" fill="url(#ico-cal-bg)" />
          <rect x="24" y="24" width="464" height="132" fill="url(#ico-cal-red)" />
          <rect x="24" y="154" width="464" height="2" fill="rgba(0,0,0,0.08)" />
          <text
            x="256"
            y="114"
            textAnchor="middle"
            fontFamily="-apple-system, BlinkMacSystemFont, sans-serif"
            fontSize="66"
            fontWeight="700"
            letterSpacing="4"
            fill="#FFFFFF"
          >
            DEC
          </text>
          <text
            x="256"
            y="398"
            textAnchor="middle"
            fontFamily="-apple-system, BlinkMacSystemFont, sans-serif"
            fontSize="252"
            fontWeight="400"
            letterSpacing="-8"
            fill="#1D1D1F"
          >
            15
          </text>
        </g>
        <rect
          x="24"
          y="24"
          width="464"
          height="464"
          rx="108"
          ry="108"
          fill="none"
          stroke="rgba(0,0,0,0.1)"
          strokeWidth="4"
        />
      </symbol>

      <symbol id="ico-teams" viewBox="4 4 36 38">
        <path
          fill="url(#ico-tm-a)"
          d="M22 20h12c3.314 0 6 2.686 6 6v10c0 3.314-2.686 6-6 6s-6-2.686-6-6V26c0-3.314-2.686-6-6-6"
        />
        <path
          fill="url(#ico-tm-b)"
          d="M8 24c0-3.314 2.686-6 6-6h8c3.314 0 6 2.686 6 6v12c0 3.314 2.686 6 6 6H18c-5.523 0-10-4.477-10-10z"
        />
        <circle cx="33" cy="13" r="5" fill="url(#ico-tm-a)" />
        <circle cx="18" cy="10" r="6" fill="url(#ico-tm-b)" />
        <rect width="16" height="16" x="4" y="23" fill="url(#ico-tm-k)" rx="3.25" />
        <path fill="#fff" d="M15.48 28.1h-2.45v7.47h-2.06V28.1H8.52v-1.68h6.96z" />
      </symbol>
    </>
  );
}

function MultiShapeUiSymbols() {
  return (
    <>
      <symbol id="ico-briefcase" viewBox="0 0 24 24">
        <rect
          width="20"
          height="14"
          x="2"
          y="7"
          rx="2"
          ry="2"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"
        />
      </symbol>

      <symbol id="ico-user" viewBox="0 0 24 24">
        <circle cx="12" cy="8" r="4" fill="none" stroke="currentColor" strokeWidth="2" />
        <path
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          d="M20 21a8 8 0 0 0-16 0"
        />
      </symbol>

      <symbol id="ico-lock" viewBox="0 0 24 24">
        <rect
          width="18"
          height="11"
          x="3"
          y="11"
          rx="2"
          ry="2"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          d="M7 11V7a5 5 0 0 1 10 0v4"
        />
      </symbol>
    </>
  );
}

export function IconSprite() {
  return (
    <svg className="icon-sprite" aria-hidden="true">
      <SpriteDefs />
      <BrandAppSymbols />
      <MultiShapeUiSymbols />
      {STROKE_PATH_ICONS.map((icon) => (
        <symbol key={icon.id} id={`ico-${icon.id}`} viewBox="0 0 24 24">
          <path
            fill="none"
            stroke="currentColor"
            strokeWidth={icon.strokeWidth}
            strokeLinecap="round"
            strokeLinejoin={icon.lineJoin}
            d={icon.d}
          />
        </symbol>
      ))}
    </svg>
  );
}
