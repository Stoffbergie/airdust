export const RELEASES_URL = "https://github.com/Stoffbergie/airdust/releases";
export const REPO_URL = "https://github.com/Stoffbergie/airdust";

export const HERO_PREVIEW_AVIF_SRCSET =
  "/images/app-preview-480.avif 480w, /images/app-preview-768.avif 768w, /images/app-preview-1180.avif 1180w, /images/app-preview-1680.avif 1680w";

export const HERO_PREVIEW_WEBP_SRCSET =
  "/images/app-preview-480.webp 480w, /images/app-preview-768.webp 768w, /images/app-preview-1180.webp 1180w, /images/app-preview-1680.webp 1680w";

export const HERO_PREVIEW_SIZES = "(max-width: 1212px) calc(100vw - 32px), 1180px";

export interface DustMote {
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
  readonly fill: string;
  readonly opacity: number;
  readonly blur?: boolean;
}

export const HERO_MOTES: ReadonlyArray<DustMote> = [
  { cx: 242, cy: 148, r: 1.4, fill: "var(--color-sunlight)", opacity: 0.82 },
  { cx: 318, cy: 212, r: 1.1, fill: "#ffffff", opacity: 0.65 },
  { cx: 406, cy: 116, r: 1.8, fill: "var(--color-sunlight)", opacity: 0.72 },
  { cx: 488, cy: 264, r: 1.2, fill: "var(--color-sunlight)", opacity: 0.78 },
  { cx: 562, cy: 176, r: 1.5, fill: "#ffffff", opacity: 0.58 },
  { cx: 648, cy: 96, r: 1.3, fill: "var(--color-sunlight)", opacity: 0.7 },
  { cx: 774, cy: 154, r: 1.6, fill: "var(--color-sunlight)", opacity: 0.68 },
  { cx: 842, cy: 242, r: 1.1, fill: "#ffffff", opacity: 0.52 },
  { cx: 964, cy: 182, r: 1.4, fill: "var(--color-sunlight)", opacity: 0.62 },
  { cx: 1096, cy: 236, r: 1.2, fill: "#ffffff", opacity: 0.48 },
  { cx: 354, cy: 348, r: 1.5, fill: "var(--color-sunlight)", opacity: 0.74 },
  { cx: 526, cy: 392, r: 1.2, fill: "#ffffff", opacity: 0.56 },
  { cx: 294, cy: 462, r: 1.6, fill: "var(--color-sunlight)", opacity: 0.7 },
  { cx: 212, cy: 288, r: 4.5, fill: "var(--color-sunlight)", opacity: 0.28, blur: true },
  { cx: 458, cy: 194, r: 5.5, fill: "var(--color-sunlight)", opacity: 0.22, blur: true },
  { cx: 888, cy: 128, r: 4.8, fill: "#ffffff", opacity: 0.2, blur: true },
  { cx: 1142, cy: 312, r: 5.2, fill: "var(--color-sunlight)", opacity: 0.22, blur: true },
  { cx: 164, cy: 492, r: 6, fill: "var(--color-sunlight)", opacity: 0.26, blur: true },
];

export const PAPER_MOTES: ReadonlyArray<DustMote> = [
  { cx: 24, cy: 74, r: 2.2, fill: "#4f63b8", opacity: 0.58 },
  { cx: 34, cy: 64, r: 1.4, fill: "#8294d6", opacity: 0.64 },
  { cx: 44, cy: 80, r: 1.9, fill: "#4f63b8", opacity: 0.52 },
  { cx: 52, cy: 58, r: 2.4, fill: "#6b7ec9", opacity: 0.54 },
  { cx: 62, cy: 70, r: 1.3, fill: "#4f63b8", opacity: 0.5 },
  { cx: 72, cy: 52, r: 1.8, fill: "#8fa0dc", opacity: 0.56 },
  { cx: 80, cy: 64, r: 2.6, fill: "#4f63b8", opacity: 0.38, blur: true },
  { cx: 88, cy: 78, r: 1.5, fill: "#6b7ec9", opacity: 0.46 },
  { cx: 96, cy: 48, r: 1.6, fill: "#4f63b8", opacity: 0.48 },
  { cx: 106, cy: 60, r: 1.2, fill: "#8fa0dc", opacity: 0.48 },
  { cx: 114, cy: 42, r: 2.2, fill: "#6b7ec9", opacity: 0.42 },
  { cx: 122, cy: 72, r: 1.4, fill: "#4f63b8", opacity: 0.38 },
  { cx: 132, cy: 54, r: 1.8, fill: "#8294d6", opacity: 0.44 },
  { cx: 142, cy: 36, r: 1.5, fill: "#4f63b8", opacity: 0.4 },
  { cx: 150, cy: 64, r: 2.5, fill: "#8fa0dc", opacity: 0.3, blur: true },
  { cx: 158, cy: 46, r: 1.3, fill: "#4f63b8", opacity: 0.36 },
  { cx: 168, cy: 30, r: 1.9, fill: "#6b7ec9", opacity: 0.34 },
  { cx: 178, cy: 54, r: 1.4, fill: "#8294d6", opacity: 0.32 },
  { cx: 188, cy: 38, r: 2.8, fill: "#8fa0dc", opacity: 0.24, blur: true },
  { cx: 198, cy: 24, r: 1.4, fill: "#4f63b8", opacity: 0.3 },
  { cx: 208, cy: 46, r: 1.2, fill: "#6b7ec9", opacity: 0.28 },
  { cx: 220, cy: 32, r: 1.7, fill: "#8294d6", opacity: 0.26 },
  { cx: 234, cy: 18, r: 1.3, fill: "#4f63b8", opacity: 0.26 },
  { cx: 246, cy: 38, r: 1.5, fill: "#8fa0dc", opacity: 0.22 },
  { cx: 260, cy: 24, r: 1.6, fill: "#4f63b8", opacity: 0.2 },
  { cx: 276, cy: 14, r: 1.2, fill: "#8fa0dc", opacity: 0.18 },
  { cx: 294, cy: 22, r: 1.4, fill: "#6b7ec9", opacity: 0.14 },
  { cx: 312, cy: 10, r: 1.1, fill: "#8fa0dc", opacity: 0.12 },
  { cx: 64, cy: 42, r: 1.3, fill: "#4f63b8", opacity: 0.38 },
  { cx: 104, cy: 32, r: 1.5, fill: "#8294d6", opacity: 0.34 },
  { cx: 136, cy: 22, r: 1.2, fill: "#4f63b8", opacity: 0.28 },
  { cx: 176, cy: 16, r: 1.4, fill: "#8fa0dc", opacity: 0.24 },
  { cx: 56, cy: 86, r: 1.3, fill: "#8294d6", opacity: 0.38 },
  { cx: 108, cy: 82, r: 1.5, fill: "#6b7ec9", opacity: 0.3 },
  { cx: 148, cy: 74, r: 1.2, fill: "#4f63b8", opacity: 0.24 },
  { cx: 192, cy: 64, r: 1.1, fill: "#8fa0dc", opacity: 0.18 },
];

export const SCOPE_MOTES: ReadonlyArray<DustMote> = [
  { cx: 820, cy: 86, r: 1.4, fill: "var(--color-sunlight)", opacity: 0.72 },
  { cx: 944, cy: 64, r: 1.1, fill: "#ffffff", opacity: 0.54 },
  { cx: 1112, cy: 112, r: 1.6, fill: "var(--color-sunlight)", opacity: 0.62 },
  { cx: 1276, cy: 188, r: 1.3, fill: "#ffffff", opacity: 0.46 },
  { cx: 718, cy: 134, r: 1.2, fill: "var(--color-sunlight)", opacity: 0.58 },
  { cx: 1310, cy: 364, r: 1.5, fill: "var(--color-sunlight)", opacity: 0.52 },
  { cx: 678, cy: 488, r: 1.2, fill: "#ffffff", opacity: 0.42 },
  { cx: 1196, cy: 512, r: 1.4, fill: "var(--color-sunlight)", opacity: 0.54 },
];

export const DUSK_MOTES: ReadonlyArray<DustMote> = [
  { cx: 284, cy: 184, r: 1.3, fill: "var(--color-sunlight)", opacity: 0.48 },
  { cx: 442, cy: 248, r: 1.1, fill: "#ffffff", opacity: 0.38 },
  { cx: 612, cy: 312, r: 1.4, fill: "var(--color-sunlight)", opacity: 0.52 },
  { cx: 836, cy: 276, r: 1.2, fill: "var(--color-sunlight)", opacity: 0.45 },
  { cx: 1044, cy: 212, r: 1.3, fill: "#ffffff", opacity: 0.36 },
  { cx: 1186, cy: 322, r: 1.5, fill: "var(--color-sunlight)", opacity: 0.48 },
  { cx: 364, cy: 364, r: 1.2, fill: "var(--color-sunlight)", opacity: 0.56 },
  { cx: 728, cy: 388, r: 1.4, fill: "var(--color-sunlight)", opacity: 0.62 },
  { cx: 952, cy: 374, r: 1.1, fill: "#ffffff", opacity: 0.44 },
];

export interface ScopeRowData {
  readonly icon: "mail" | "teams" | "calendar" | "personal";
  readonly title: string;
  readonly kind: string;
  readonly onLabel?: string;
  readonly strongOn?: boolean;
  readonly checked?: boolean;
  readonly locked?: boolean;
  readonly dimmedIcon?: boolean;
  readonly ariaLabel?: string;
}

export interface AgentScopePanel {
  readonly id: "inbox" | "research" | "cal";
  readonly tabLabel: string;
  readonly client: string;
  readonly rows: ReadonlyArray<ScopeRowData>;
}

export const AGENT_SCOPE_PANELS: ReadonlyArray<AgentScopePanel> = [
  {
    id: "inbox",
    tabLabel: "Inbox assistant",
    client: "Claude Desktop",
    rows: [
      {
        icon: "mail",
        title: "dirk@tidewell.co",
        kind: "Work mail",
        onLabel: "Read & draft",
        strongOn: true,
        checked: true,
        ariaLabel: "Work mail for Inbox assistant",
      },
      {
        icon: "teams",
        title: "Tidewell",
        kind: "Teams",
        onLabel: "Read only",
        checked: true,
        ariaLabel: "Tidewell Teams for Inbox assistant",
      },
      {
        icon: "calendar",
        title: "Work",
        kind: "Calendar",
        onLabel: "Read only",
        checked: true,
        ariaLabel: "Work calendar for Inbox assistant",
      },
      { icon: "personal", title: "dirk@stoffberg.dev", kind: "Personal mail", locked: true },
    ],
  },
  {
    id: "research",
    tabLabel: "Research",
    client: "Codex",
    rows: [
      {
        icon: "mail",
        title: "dirk@tidewell.co",
        kind: "Work mail",
        onLabel: "Read only",
        checked: true,
        ariaLabel: "Work mail for Research",
      },
      {
        icon: "teams",
        title: "Tidewell",
        kind: "Teams",
        onLabel: "Read only",
        checked: true,
        ariaLabel: "Tidewell Teams for Research",
      },
      {
        icon: "calendar",
        title: "Work",
        kind: "Calendar",
        onLabel: "Read only",
        checked: false,
        dimmedIcon: true,
        ariaLabel: "Work calendar for Research",
      },
      { icon: "personal", title: "dirk@stoffberg.dev", kind: "Personal mail", locked: true },
    ],
  },
  {
    id: "cal",
    tabLabel: "Calendar helper",
    client: "Claude Desktop",
    rows: [
      {
        icon: "mail",
        title: "dirk@tidewell.co",
        kind: "Work mail",
        onLabel: "Read only",
        checked: false,
        dimmedIcon: true,
        ariaLabel: "Work mail for Calendar helper",
      },
      {
        icon: "teams",
        title: "Tidewell",
        kind: "Teams",
        onLabel: "Read only",
        checked: false,
        dimmedIcon: true,
        ariaLabel: "Tidewell Teams for Calendar helper",
      },
      {
        icon: "calendar",
        title: "Work",
        kind: "Calendar",
        onLabel: "Read & propose",
        strongOn: true,
        checked: true,
        ariaLabel: "Work calendar for Calendar helper",
      },
      { icon: "personal", title: "dirk@stoffberg.dev", kind: "Personal mail", locked: true },
    ],
  },
];

export const HORIZON_HOURS: ReadonlyArray<{ readonly label: string; readonly pct: number }> = [
  { label: "09:00", pct: 0 },
  { label: "10:00", pct: 12.5 },
  { label: "11:00", pct: 25 },
  { label: "12:00", pct: 37.5 },
  { label: "13:00", pct: 50 },
  { label: "14:00", pct: 62.5 },
  { label: "15:00", pct: 75 },
  { label: "16:00", pct: 87.5 },
  { label: "17:00", pct: 100 },
];

export const FAQ_ITEMS: ReadonlyArray<{ readonly q: string; readonly a: string }> = [
  {
    q: "What happens to my existing emails and chats?",
    a: "Nothing is moved or deleted. Start from zero clears your Airdust inbox so only new messages land there, while keeping every existing email and chat searchable.",
  },
  {
    q: "Can an assistant send an email or chat without asking me?",
    a: "Never. Connected assistants can answer questions across the accounts you turn on and prepare draft replies, but nothing sends until you review and approve it.",
  },
  {
    q: "Does Airdust have built-in AI?",
    a: "No. Airdust has no built-in LLM. Instead, you connect Claude Desktop, Codex, or any assistant you already use, pick which accounts it can read, and keep everything else completely local.",
  },
  {
    q: "Do I have to give up Apple Mail or Teams?",
    a: "Not at all. Everything stays in sync with your existing accounts, so you can open Apple Mail, Teams, or Calendar anytime and pick up right where you left off.",
  },
];
