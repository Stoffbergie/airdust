import type { PickedFile } from "../outgoingFiles.ts";
import type { ComposerFiles } from "../useComposerFiles.ts";
import type { AttachedFileItem } from "../workspaceTypes.ts";

/** The files on a new message, and how to add or remove some. They stand under its text. */
export function toComposerFiles(message: {
  readonly attachments: ReadonlyArray<AttachedFileItem>;
  readonly isAttaching: boolean;
  readonly attach: (files: ReadonlyArray<PickedFile>) => void;
  readonly onChange: (files: ReadonlyArray<AttachedFileItem>) => void;
}): ComposerFiles {
  return {
    attached: message.attachments,
    isAttaching: message.isAttaching,
    placesPictures: false,
    onAttach: message.attach,
    onChange: message.onChange,
  };
}
