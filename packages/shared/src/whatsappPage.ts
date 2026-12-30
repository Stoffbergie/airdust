/** Something to do in a conversation, in WhatsApp's own window or on its web page. */
export type WindowTask =
  | {
      readonly kind: "file";
      readonly path: string;
      /** Whether it is a photo or video to show in the chat, and not a document. */
      readonly isMedia: boolean;
    }
  | {
      readonly kind: "answer";
      /** The message it quotes. Only the page can also send a text by itself. */
      readonly messageId?: string | undefined;
      readonly text: string;
      /** Whether an earlier try can have left the text in WhatsApp's box. */
      readonly mayBeLeft: boolean;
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

/** A conversation, as far as the page needs to find it, with its newest messages first. */
export interface PageChat {
  readonly names: ReadonlyArray<string>;
  /** The digits of the person's number, or nothing for a group and for who hides it. */
  readonly phone: string;
  /** The digits of the number that WhatsApp has on this Mac, which the page has to have too. */
  readonly ownPhone: string;
  readonly messages: ReadonlyArray<{ readonly id: string }>;
}

export type PageTask = WindowTask & { readonly chat: PageChat };

/** One thing to do on the hidden page of WhatsApp Web that the app keeps. */
export interface PageJob {
  readonly id: string;
  readonly task: PageTask;
}

/** What the app tells the background service about a job that it did. */
export interface PageReport {
  readonly jobId: string;
  readonly answer: WindowAnswer;
}
