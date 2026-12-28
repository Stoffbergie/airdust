import { useMemo, useState } from "react";

import type { MailThreadMessage } from "@airdust/contracts";

import { buildPrintedMail, type MailFit } from "./printedMail.ts";

/** The pages of mails, which are first laid out on screen to see how far each has to shrink. */
export function usePrintedPages(
  subject: string,
  mails: ReadonlyArray<MailThreadMessage> | undefined,
) {
  const html = useMemo(() => mails && buildPrintedMail(subject, mails), [subject, mails]);
  const [fitted, setFitted] = useState<{
    readonly html: string | undefined;
    readonly fits: ReadonlyArray<MailFit>;
  }>();
  const fits = fitted?.html === html ? fitted?.fits : undefined;
  const printedHtml = useMemo(
    () => mails && fits && buildPrintedMail(subject, mails, fits),
    [subject, mails, fits],
  );
  return {
    /** The pages to look at. Undefined while the mails are being read. */
    html,
    /** The pages to print. Undefined until those to look at were laid out. */
    printedHtml,
    /** Takes how each mail was fitted to the page, once the pages show. */
    fit: (next: ReadonlyArray<MailFit>) => setFitted({ html, fits: next }),
  };
}

export type PrintedPages = ReturnType<typeof usePrintedPages>;
