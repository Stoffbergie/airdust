import { findAcceptedFiles, isPicture, keepAccepted, type PickedFile } from "../outgoingFiles.ts";
import type { ComposerFiles } from "../useComposerFiles.ts";
import type { AttachedFileItem } from "../workspaceTypes.ts";

/** Whether an account only takes pictures, and there is another file among these. */
export function lacksPictures(files: ReadonlyArray<AttachedFileItem>, accountId: string): boolean {
  return findAcceptedFiles(accountId) === "pictures" && !files.every(isPicture);
}

/** The files on a new message, and how to add or remove some. They stand under its text. */
export function toComposerFiles(
  message: {
    readonly attachments: ReadonlyArray<AttachedFileItem>;
    readonly isAttaching: boolean;
    readonly attach: (files: ReadonlyArray<PickedFile>) => void;
    readonly onChange: (files: ReadonlyArray<AttachedFileItem>) => void;
  },
  accountId: string | undefined,
): ComposerFiles {
  const accepted = findAcceptedFiles(accountId);
  return {
    attached: message.attachments,
    isAttaching: message.isAttaching,
    placesPictures: false,
    accepted,
    onAttach: (picked) => {
      const files = keepAccepted(picked, accepted);
      if (files.length > 0) message.attach(files);
    },
    onChange: message.onChange,
  };
}
