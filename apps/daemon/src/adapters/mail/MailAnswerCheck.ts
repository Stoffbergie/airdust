// @effect-diagnostics globalTimers:off
import { lines } from "./appleScriptText.ts";
import type { MailScriptRunner } from "./mailScripting.ts";
import { runScriptWithMailOpen } from "./openMail.ts";

const ANSWER_TIMEOUT_MS = 600_000;
const QUIET_MS = 3_000;
const QUESTION = lines(
  "with timeout of 600 seconds",
  '  tell application "Mail" to count accounts',
  "end timeout",
);

/**
 * Asks Mail something harmless before it gets a mail. macOS holds the first question until the
 * owner has allowed Airdust to control Mail, which can take any time and must not count as a mail
 * that failed.
 */
export class MailAnswerCheck {
  private isAsking = false;
  private readonly runner: MailScriptRunner;
  private readonly onLateAnswer: () => void;

  constructor(runner: MailScriptRunner, onLateAnswer: () => void) {
    this.runner = runner;
    this.onLateAnswer = onLateAnswer;
  }

  /**
   * Resolves to true once Mail or macOS has answered, also with a refusal. Resolves to false when
   * the question stays open, and then calls `onLateAnswer` as soon as there is an answer.
   */
  isAnswered(): Promise<boolean> {
    if (this.isAsking) return Promise.resolve(false);
    return new Promise((resolve) => {
      let isLate = false;
      const waitQuietly = (): boolean => {
        setTimeout(() => {
          isLate = true;
          resolve(false);
        }, QUIET_MS).unref();
        return true;
      };
      const finish = (): void => {
        this.isAsking = false;
        if (isLate) this.onLateAnswer();
        else resolve(true);
      };
      this.isAsking = true;
      runScriptWithMailOpen(this.runner, QUESTION, ANSWER_TIMEOUT_MS, waitQuietly).then(
        finish,
        finish,
      );
    });
  }
}
