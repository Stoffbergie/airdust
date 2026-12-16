export type ComposeMode = "email" | "teams" | "agent";
export type FormatKind = "bold" | "italic" | "underline" | "link";

export interface DraftAttachment {
  readonly id: string;
  readonly name: string;
  readonly size: string;
}

export interface ModeDraft {
  readonly target: string;
  readonly subject: string;
  readonly body: string;
  readonly attachments: ReadonlyArray<DraftAttachment>;
}

export const MODE_OPTIONS: ReadonlyArray<{ readonly value: ComposeMode; readonly label: string }> =
  [
    { value: "email", label: "Email" },
    { value: "teams", label: "Teams" },
    { value: "agent", label: "Agent draft" },
  ];

export const INITIAL_DRAFTS: Record<ComposeMode, ModeDraft> = {
  email: {
    target: "Annelie Kruger <annelie@tidewell.co>",
    subject: "Q4 runway numbers before Thursday's board call",
    body: "Attached the runway notes alongside the final deck. Slide 6 matches finance now, so we are ready for Thursday.",
    attachments: [{ id: "deck", name: "Board-deck-Q4-v6.pdf", size: "2.4 MB" }],
  },
  teams: {
    target: "product-launch",
    subject: "",
    body: "Notarized arm64 build is verified and ready for launch review.",
    attachments: [],
  },
  agent: {
    target: "Daniel Kessler <daniel@partner.io>",
    subject: "Re: Contract renewal redlines · §4.2",
    body: "Drafted for human approval before sending from dirk@tidewell.co.",
    attachments: [],
  },
};

const FORMAT_WRAPPERS: Record<
  FormatKind,
  { readonly open: string; readonly close: string; readonly fallback: string }
> = {
  bold: { open: "**", close: "**", fallback: "bold" },
  italic: { open: "_", close: "_", fallback: "italic" },
  underline: { open: "<u>", close: "</u>", fallback: "text" },
  link: { open: "[", close: "](https://)", fallback: "label" },
};

export function wrapSelection(
  body: string,
  start: number,
  end: number,
  kind: FormatKind,
): { readonly nextBody: string; readonly nextPos: number } {
  const spec = FORMAT_WRAPPERS[kind];
  const selected = body.slice(start, end) || spec.fallback;
  const wrapped = `${spec.open}${selected}${spec.close}`;
  return {
    nextBody: `${body.slice(0, start)}${wrapped}${body.slice(end)}`,
    nextPos: start + wrapped.length,
  };
}

export function createAttachmentFromFile(file: File, seq: number): DraftAttachment {
  const kb = Math.max(1, Math.round(file.size / 1024));
  const size = kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${String(kb)} KB`;
  return { id: `f-${String(seq)}`, name: file.name, size };
}
