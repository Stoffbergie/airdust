import type { AttachedFileItem } from "../../../workspace/workspaceTypes.ts";
import type { PickedFile } from "../../files/outgoingFiles.ts";
import type { ComposerFiles } from "../editor/useComposerFiles.ts";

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
