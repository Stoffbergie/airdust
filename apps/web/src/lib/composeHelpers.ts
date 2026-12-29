import type { WrittenText } from "@airdust/contracts";

import type { AttachedFileItem } from "./workspaceTypes.ts";

/** The message being forwarded, as kept by the daemon. */
export interface ForwardedOriginal extends AttachedFileItem {
  readonly preview: string;
}

export interface EmailDraft {
  readonly mayHaveBeenSent?: boolean | undefined;
  readonly target: string;
  readonly cc: string;
  readonly bcc: string;
  readonly subject: string;
  readonly body: string;
  /** How the body is formatted. A draft from an older version has Markdown in it instead. */
  readonly written?: WrittenText | undefined;
  readonly attachments: ReadonlyArray<AttachedFileItem>;
  readonly original?: ForwardedOriginal | undefined;
  /** False when the signature is left out of this mail. */
  readonly withSignature?: boolean | undefined;
}

export const EMPTY_EMAIL_DRAFT: EmailDraft = {
  target: "",
  cc: "",
  bcc: "",
  subject: "",
  body: "",
  attachments: [],
};
