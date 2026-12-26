import { toast } from "@ui-sdk/react/toast";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { MailThreadDetail } from "@airdust/contracts";

import { type DesktopPrinter, printOnDesktop } from "./desktopHost.ts";
import { listPrintableFiles, type PrintableFile } from "./printableFiles.ts";
import { type PrintedPages, usePrintedPages } from "./usePrintedPages.ts";
import { usePrinters } from "./usePrinters.ts";
import { useWholeMails } from "./useWholeMails.ts";
import { toastRpcError } from "./workspaceActionHelpers.ts";

/** How somebody wants a conversation on paper. */
export interface PrintChoices {
  /** Undefined for the usual printer. */
  readonly printerId?: string | undefined;
  readonly copies: number;
  readonly isTwoSided: boolean;
  readonly isColour: boolean;
  readonly isWhole: boolean;
  readonly fileKeys: ReadonlySet<string>;
}

const FIRST_CHOICES: PrintChoices = {
  copies: 1,
  isTwoSided: true,
  isColour: true,
  isWhole: false,
  fileKeys: new Set(),
};

export interface MailPrint {
  readonly choices: PrintChoices;
  readonly change: (change: Partial<PrintChoices>) => void;
  /** Undefined while they are being looked up. */
  readonly printers: ReadonlyArray<DesktopPrinter> | undefined;
  readonly printer: DesktopPrinter | undefined;
  readonly mailCount: number;
  readonly hasSingleMail: boolean;
  readonly files: ReadonlyArray<PrintableFile>;
  readonly chosenFiles: ReadonlyArray<PrintableFile>;
  readonly pages: PrintedPages;
  readonly isPrinting: boolean;
  readonly print: () => Promise<void>;
}

function selectMailsToPrint(
  messages: MailThreadDetail["messages"],
  messageId: string | undefined,
  isWhole: boolean,
): MailThreadDetail["messages"] {
  if (isWhole || messageId === undefined) return messages;
  const one = messages.find((message) => message.id === messageId);
  return one === undefined ? messages : [one];
}

async function submitPrintJob(args: {
  readonly html: string;
  readonly subject: string;
  readonly choices: PrintChoices;
  readonly attachments: ReadonlyArray<PrintableFile>;
  readonly printer: DesktopPrinter;
}): Promise<void> {
  const warning = await printOnDesktop({
    html: args.html,
    name: args.subject.trim() || "Email",
    copies: args.choices.copies,
    isTwoSided: args.choices.isTwoSided,
    isColour: args.choices.isColour,
    attachments: args.attachments,
    printerId: args.printer.id,
  });
  if (warning !== undefined) toast.error(warning);
  else toast(`Printing on ${args.printer.name}`);
}

function usePrintSubmission(onDoneRef: { readonly current: () => void }) {
  const [isPrinting, setIsPrinting] = useState(false);
  const isPrintingRef = useRef(false);
  const submit = async (args: Parameters<typeof submitPrintJob>[0]) => {
    isPrintingRef.current = true;
    setIsPrinting(true);
    try {
      await submitPrintJob(args);
      onDoneRef.current();
    } catch (error) {
      toastRpcError(error, "That could not be printed");
      isPrintingRef.current = false;
      setIsPrinting(false);
    }
  };
  return { isPrinting, isPrintingRef, submit };
}

/**
 * Prepares a conversation for paper as it is now, also when mail comes in meanwhile. `messageId` is
 * the mail to print when not all of it is wanted.
 */
export function useMailPrint(
  detail: MailThreadDetail,
  messageId: string | undefined,
  onDone: () => void,
): MailPrint {
  const [{ inboxId, subject, messages }] = useState(detail);
  const [frozenMessageId] = useState(messageId);
  const hasSingleMail =
    frozenMessageId !== undefined && messages.some((message) => message.id === frozenMessageId);
  const [choices, setChoices] = useState<PrintChoices>(() => ({
    ...FIRST_CHOICES,
    isWhole: !hasSingleMail,
  }));
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);
  const { isPrinting, isPrintingRef, submit } = usePrintSubmission(onDoneRef);
  const printers = usePrinters();
  const printer = printers?.find(({ id }) => id === choices.printerId) ?? printers?.[0];
  const chosenMails = useMemo(
    () => selectMailsToPrint(messages, frozenMessageId, choices.isWhole),
    [messages, frozenMessageId, choices.isWhole],
  );
  const giveUp = useCallback(
    (reason: unknown) => {
      if (isPrintingRef.current) return;
      toastRpcError(reason, "That could not be printed");
      onDoneRef.current();
    },
    [isPrintingRef],
  );
  const mails = useWholeMails(inboxId, chosenMails, giveUp);
  const pages = usePrintedPages(subject, mails);
  const files = listPrintableFiles(mails ?? []);
  const chosenFiles = files.filter((file) => choices.fileKeys.has(file.key));

  const print = async () => {
    const html = pages.printedHtml;
    if (printer === undefined || html === undefined) return;
    await submit({ html, subject, choices, attachments: chosenFiles, printer });
  };

  return {
    choices,
    change: (change) => setChoices((current) => ({ ...current, ...change })),
    printers,
    printer,
    mailCount: messages.length,
    hasSingleMail,
    files,
    chosenFiles,
    pages,
    isPrinting,
    print,
  };
}
