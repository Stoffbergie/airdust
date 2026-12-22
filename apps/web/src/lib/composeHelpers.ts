import type { AttachedFileItem } from "./workspaceTypes.ts";

export type FormatKind = "bold" | "italic" | "underline" | "bullet" | "quote" | "link";

export interface EmailDraft {
  readonly mayHaveBeenSent?: boolean | undefined;
  readonly target: string;
  readonly cc: string;
  readonly bcc: string;
  readonly subject: string;
  readonly body: string;
  readonly attachments: ReadonlyArray<AttachedFileItem>;
}

export const EMPTY_EMAIL_DRAFT: EmailDraft = {
  target: "",
  cc: "",
  bcc: "",
  subject: "",
  body: "",
  attachments: [],
};

export const INITIAL_EMAIL_DRAFT: EmailDraft = {
  target: "Annelie Kruger <annelie@tidewell.co>",
  cc: "",
  bcc: "",
  subject: "Q4 runway numbers before Thursday's board call",
  body: "Attached the runway notes alongside the final deck. Slide 6 matches finance now, so we are ready for Thursday.",
  attachments: [{ id: "deck", name: "Board-deck-Q4-v6.pdf", size: "2.4 MB" }],
};

const FORMAT_WRAPPERS: Record<
  FormatKind,
  { readonly open: string; readonly close: string; readonly fallback: string }
> = {
  bold: { open: "**", close: "**", fallback: "bold" },
  italic: { open: "_", close: "_", fallback: "italic" },
  underline: { open: "<u>", close: "</u>", fallback: "text" },
  bullet: { open: "\n- ", close: "", fallback: "item" },
  quote: { open: "\n> ", close: "", fallback: "quote" },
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

export function createAttachmentFromFile(file: File, seq: number): AttachedFileItem {
  const kb = Math.max(1, Math.round(file.size / 1024));
  const size = kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${String(kb)} KB`;
  return { id: `f-${String(seq)}`, name: file.name, size, file };
}
