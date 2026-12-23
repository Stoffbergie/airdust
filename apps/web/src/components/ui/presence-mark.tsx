interface PresenceLook {
  readonly tone: string;
  readonly label: string;
}

const PRESENCE: ReadonlyMap<string, PresenceLook> = new Map([
  ["online", { tone: "bg-ok", label: "Active" }],
  ["busy", { tone: "bg-danger", label: "Busy" }],
  ["meeting", { tone: "bg-danger", label: "In a meeting" }],
  ["idle", { tone: "bg-overlap", label: "Away" }],
  [
    "offline",
    { tone: "border-[1.5px] border-ink-faint bg-[var(--sheet-canvas)]", label: "Offline" },
  ],
]);

/** Dot on the lower right of a face. Draws nothing while presence is not known. */
export function PresenceMark({ presence }: { readonly presence: string }) {
  const look = PRESENCE.get(presence);
  if (look === undefined) return null;
  return (
    <span
      role="img"
      aria-label={look.label}
      title={look.label}
      className={`absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full ring-2 ring-[var(--sheet-canvas)] ${look.tone}`}
    />
  );
}
