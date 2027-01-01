import type { MailThreadDetail } from "@airdust/contracts";

import { ActionButton } from "../../../ui/controls/action-button.tsx";
import { PaneDialog } from "../../../ui/popups/pane-dialog.tsx";
import { MailPrintChoices } from "./MailPrintChoices.tsx";
import { MailPrintPreview } from "./MailPrintPreview.tsx";
import { useMailPrint } from "./useMailPrint.ts";

/** What to print of a conversation, on which printer and how, next to the pages it makes. */
export function MailPrintDialog(props: {
  readonly detail: MailThreadDetail;
  /** The mail that is printed when not the whole conversation is. */
  readonly messageId: string | undefined;
  readonly onClose: () => void;
}) {
  const { onClose } = props;
  const print = useMailPrint(props.detail, props.messageId, onClose);
  const isReady =
    print.mailCount > 0 && print.printer !== undefined && print.pages.printedHtml !== undefined;
  return (
    <PaneDialog
      label="Print"
      isBusy={print.isPrinting}
      onSubmit={() => void print.print()}
      onClose={onClose}
      isSideFixed
      side={
        <MailPrintPreview
          html={print.pages.html}
          onFitted={print.pages.fit}
          isColour={print.choices.isColour}
          fileCount={print.chosenFiles.length}
        />
      }
      footer={
        <>
          <ActionButton tone="ghost" onClick={onClose}>
            Cancel
          </ActionButton>
          <ActionButton type="submit" disabled={!isReady}>
            Print
          </ActionButton>
        </>
      }
    >
      <MailPrintChoices print={print} />
    </PaneDialog>
  );
}
