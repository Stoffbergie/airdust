/** Something to do in a conversation, in WhatsApp's own window. */
export type WindowTask =
  | {
      readonly kind: "file";
      readonly path: string;
    }
  | {
      readonly kind: "text";
      readonly text: string;
      /** Whether an earlier try can have left the text in WhatsApp's box. */
      readonly mayBeLeft: boolean;
    }
  | {
      readonly kind: "answer";
      /** The message it quotes. */
      readonly messageId: string;
      readonly text: string;
      /** Whether an earlier try can have left the text in WhatsApp's box. */
      readonly mayBeLeft: boolean;
    }
  | {
      readonly kind: "change";
      /** The newest message of the chat, which the person sent. */
      readonly messageId: string;
      /** What it says until then, with the signs for its looks. */
      readonly original: string;
      readonly text: string;
    }
  | {
      readonly kind: "react";
      readonly messageId: string;
      readonly emoji: string;
      readonly isOn: boolean;
    }
  | { readonly kind: "read" };

/** How it went. Without a reason everything was done. */
export interface WindowAnswer {
  readonly reason?: string | undefined;
  /** Whether a message can be on its way, also when something went wrong after that. */
  readonly mayBeSent: boolean;
  /** Whether it still stands in WhatsApp's window, where the person can send it. */
  readonly isLeft?: boolean | undefined;
}
