// @effect-diagnostics globalTimers:off
import { lines } from "./appleScriptText.ts";
import type { MailScriptRunner, MailScriptRunResult } from "./mailScripting.ts";
import { runScriptWithMailOpen } from "./openMail.ts";

const ANSWER_TIMEOUT_MS = 600_000;
const QUIET_MS = 3_000;
const ERR_EVENT_TIMED_OUT = -1712;
const QUESTION = lines(
  "with timeout of 600 seconds",
  '  tell application "Mail" to count accounts',
  "end timeout",
);

function isAnswer(result: MailScriptRunResult): boolean {
  if (result.ok) return true;
  const isOpenQuestion =
    result.reason === "timed_out" || result.errorNumber === ERR_EVENT_TIMED_OUT;
  return !isOpenQuestion && result.reason !== "outdated";
}

/**
 * Asks Mail something harmless before it gets the first mail. macOS holds that question until the
 * owner has allowed Airdust to control Mail, which can take any time and must not count as a mail
 * that failed. A refusal is an answer too: the mail then says why it did not go out.
 */
export class MailAnswerCheck {
  private state: "unasked" | "asked" | "quiet" | "answered" = "unasked";
  private answeredAtMs = 0;
  private readonly runner: MailScriptRunner;
  private readonly isMailWaiting: () => boolean;
  private readonly onChange: () => void;

  constructor(args: {
    readonly runner: MailScriptRunner;
    readonly isMailWaiting: () => boolean;
    readonly onChange: () => void;
  }) {
    this.runner = args.runner;
    this.isMailWaiting = args.isMailWaiting;
    this.onChange = args.onChange;
  }

  /** Whether Mail answers, and "quiet" once it is worth telling that it does not. Asks if needed. */
  readonly check = (): "asked" | "quiet" | "answered" => {
    if (this.state !== "unasked") return this.state;
    this.state = "asked";
    void this.ask();
    return "asked";
  };

  /** Whether Mail still has not answered a question from a while ago. */
  get isQuiet(): boolean {
    return this.state === "quiet";
  }

  /** When Mail was last found to answer, and so to be open. */
  get answeredSinceMs(): number {
    return this.answeredAtMs;
  }

  /** Has Mail asked once more before the next mail, also when it answered before. */
  askAgain(): void {
    if (this.state === "answered") this.state = "unasked";
  }

  private async ask(): Promise<void> {
    const quietTimer = setTimeout(() => this.change("quiet"), QUIET_MS);
    quietTimer.unref();
    const result = await runScriptWithMailOpen(
      this.runner,
      QUESTION,
      ANSWER_TIMEOUT_MS,
      this.isMailWaiting,
    );
    clearTimeout(quietTimer);
    this.change(isAnswer(result) ? "answered" : "unasked");
  }

  private change(state: "unasked" | "quiet" | "answered"): void {
    this.state = state;
    if (state === "answered") this.answeredAtMs = performance.now();
    this.onChange();
  }
}
