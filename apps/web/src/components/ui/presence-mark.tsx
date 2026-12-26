interface PresenceLook {
  readonly tone: string;
  readonly label: string;
}

const PRESENCE: ReadonlyMap<string, PresenceLook> = new Map([
  ["online", { tone: "bg-[var(--ok)]", label: "Active" }],
  ["busy", { tone: "bg-danger", label: "Busy" }],
  ["meeting", { tone: "bg-danger", label: "In a meeting" }],
  ["idle", { tone: "bg-overlap", label: "Away" }],
  [
    "offline",
    {
      tone: "border-[1.5px] border-ink-faint bg-[var(--avatar-ground,var(--sheet-canvas))]",
      label: "Offline",
    },
  ],
]);

const CORNER = { lower: "-right-0.5 -bottom-0.5", upper: "-top-0.5 -right-0.5" };

/** Plain words for a known presence state, or nothing when unknown. */
export function presenceLabel(presence: string): string | undefined {
  return PRESENCE.get(presence)?.label;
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
    />
  );
}
