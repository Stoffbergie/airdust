interface PresenceLook {
  readonly tone: string;
  readonly textTone: string;
  readonly label: string;
  /** Has a bar across it, so that it differs from the others in the same color. */
  readonly hasBar?: boolean;
}

const BUSY = { tone: "bg-danger", textTone: "text-danger" };
const AWAY = { tone: "bg-overlap", textTone: "text-overlap" };

const PRESENCE: ReadonlyMap<string, PresenceLook> = new Map([
  ["online", { tone: "bg-[var(--ok)]", textTone: "text-[var(--ok-fg)]", label: "Active" }],
  ["busy", { ...BUSY, label: "Busy" }],
  ["meeting", { ...BUSY, label: "In a meeting" }],
  ["call", { ...BUSY, label: "In a call" }],
  ["presenting", { ...BUSY, label: "Presenting" }],
  ["doNotDisturb", { ...BUSY, label: "Do not disturb", hasBar: true }],
  ["backSoon", { ...AWAY, label: "Be right back" }],
  ["idle", { ...AWAY, label: "Away" }],
  [
    "outOfOffice",
    { tone: "bg-out-of-office", textTone: "text-out-of-office", label: "Out of office" },
  ],
  [
    "offline",
    {
      tone: "border-[1.5px] border-ink-faint bg-[var(--avatar-ground,var(--sheet-canvas))]",
      textTone: "text-ink-muted",
      label: "Offline",
    },
  ],
]);

const CORNER = { lower: "-right-0.5 -bottom-0.5", upper: "-top-0.5 -right-0.5" };

/** Plain words for a known presence state, or nothing when unknown. */
export function presenceLabel(presence: string): string | undefined {
  return PRESENCE.get(presence)?.label;
}

/** What is known about whether someone is there. */
interface ShownPresence {
  readonly presence: string;
  readonly awaySince?: string | undefined;
  readonly until?: string | undefined;
}

/** What to call a presence, with since or until when if that is known: `Away since 14:20`. */
export function describePresence(shown: ShownPresence): string | undefined {
  const { presence, awaySince, until } = shown;
  const label = PRESENCE.get(presence)?.label;
  if (label === undefined) return undefined;
  if (until !== undefined) return `${label} until ${until}`;
  if (awaySince === undefined || presence === "backSoon") return label;
  return `${label} since ${awaySince}`;
}

/** What someone is doing. Nothing for who is simply there, which the dot on their face says. */
export function describeActivity(shown: ShownPresence): string | undefined {
  return shown.presence === "online" ? undefined : describePresence(shown);
}

/** Text and icon color class matching a known presence dot. */
export function presenceTextTone(presence: string): string | undefined {
  return PRESENCE.get(presence)?.textTone;
}

/** Dot in front of the words for a presence, which say what it means. */
export function PresenceDot({ presence }: { readonly presence: string }) {
  const look = PRESENCE.get(presence);
  if (look === undefined) return null;
  return (
    <span aria-hidden="true" className={`relative size-2.5 shrink-0 rounded-full ${look.tone}`}>
      {look.hasBar === true && (
        <span className="absolute inset-x-0.5 top-1 h-0.5 rounded-full bg-[var(--avatar-ground,var(--sheet-canvas))]" />
      )}
    </span>
  );
}

/** Dot on the right of a face. Draws nothing while presence is not known. */
export function PresenceMark(props: {
  readonly presence: string;
  /** Upper where the app has its mark in the lower corner. */
  readonly corner?: keyof typeof CORNER;
}) {
  const { presence, corner = "lower" } = props;
  const look = PRESENCE.get(presence);
  if (look === undefined) return null;
  return (
    <span
      role="img"
      aria-label={look.label}
      title={look.label}
      className={`absolute h-2 w-2 rounded-full ring-2 ring-[var(--avatar-ground,var(--sheet-canvas))] ${CORNER[corner]} ${look.tone}`}
    >
      {look.hasBar === true && (
        <span className="absolute inset-x-[1.5px] top-[3px] h-0.5 rounded-full bg-[var(--avatar-ground,var(--sheet-canvas))]" />
      )}
    </span>
  );
}
