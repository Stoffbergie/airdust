import type { MailWriter, MailWriterOptions } from "../mailApp.ts";
import { MailAnswerCheck } from "./MailAnswerCheck.ts";
import { readMailOutbox } from "./mailInOutbox.ts";
import { MailScriptingWorker } from "./mailScripting.ts";
import { sendMailViaAppleMail } from "./mailSendAdapter.ts";
import { MailTriageWriteback } from "./MailTriageWriteback.ts";
import { QuietMail } from "./QuietMail.ts";

/** Makes everything that writes to Apple Mail share one worker, so that only one script runs. */
export function makeMailWriter(options: MailWriterOptions): MailWriter {
  const { store, mode, isMailWaiting, onAnswer, onChanged } = options;
  const runner = new MailScriptingWorker();
  const triage = new MailTriageWriteback({ store, mode, runner, onNotify: onChanged });
  const background = mode === "live" ? new QuietMail({ store, runner, onChanged }) : undefined;
  return {
    triage,
    background,
    answers: new MailAnswerCheck({ runner, isMailWaiting, onChange: onAnswer }),
    deliver: (mail, deps) => sendMailViaAppleMail(mail, { ...deps, runner }),
    readOutbox: (isCurrent) => readMailOutbox(runner, isCurrent),
    dispose: () => {
      triage.dispose();
      background?.dispose();
      runner.dispose();
    },
  };
}
