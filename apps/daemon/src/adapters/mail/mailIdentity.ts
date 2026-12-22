import type { MailEnvelopeIdentity } from "./envelopeReader.ts";

/** What the store remembers of a message, enough to recognise it in Apple Mail's index. */
export interface StoredMailIdentity {
  readonly external_id: string;
  readonly account_id: string;
  readonly global_key: string;
  readonly sender_email: string;
  readonly created_at: number;
}

/**
 * Whether Apple Mail's row is the stored message. Its number alone does not say so, because a
 * rebuilt index gives the same numbers to other messages. A Message-ID alone does not either,
 * because scanners and report senders use the same one again.
 */
export function isSameMessage(stored: StoredMailIdentity, env: MailEnvelopeIdentity): boolean {
  return (
    stored.account_id === env.accountId &&
    stored.global_key === env.rfcMessageId &&
    stored.sender_email.toLowerCase() === env.senderEmail.toLowerCase() &&
    stored.created_at === env.dateReceivedMs
  );
}
