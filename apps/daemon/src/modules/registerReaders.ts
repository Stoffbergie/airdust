import { registerMailReader, registerTopicReader } from "./appModules.ts";
import { mailReader } from "./mail/mailReader.ts";
import { readSlackTopic } from "./slack/slackReader.ts";

/**
 * Makes known how to read what apps have, where it is not all stored or not plain text. The thread
 * that searches runs only this, as it needs nothing else of the apps.
 */
export function registerReaders(): void {
  registerMailReader(mailReader);
  registerTopicReader("slack", readSlackTopic);
}
