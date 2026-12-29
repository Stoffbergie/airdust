import { type RefObject, useEffect } from "react";

import type { WrittenText } from "@airdust/contracts";

import { toDraftText } from "./draftText.ts";
import {
  type AcceptedFiles,
  attachFiles,
  findAcceptedFiles,
  isPicture,
  keepAccepted,
  type PickedFile,
} from "./outgoingFiles.ts";
import { matchAttachments, rememberFiles } from "./placedPictures.ts";
import { newDraftId, readReply, type SavedReply, type useSavedReply } from "./savedDrafts.ts";
import type { AttachedFileItem } from "./workspaceTypes.ts";
import { insertPictures } from "./writtenEditing.ts";

/** The files on the message, and how to add or remove some. */
export interface ComposerFiles {
  readonly attached: ReadonlyArray<AttachedFileItem>;
  readonly isAttaching: boolean;
  readonly accepted?: AcceptedFiles | undefined;
  readonly onAttach: (files: ReadonlyArray<PickedFile>) => void;
  readonly onChange: (files: ReadonlyArray<AttachedFileItem>) => void;
}

/**
 * The files of an unfinished reply. In a chat its pictures stand in the text, so changing that adds
 * or removes them.
 */
export function useComposerFiles(options: {
  readonly draftKey: string;
  readonly saved: ReturnType<typeof useSavedReply>;
  readonly written: WrittenText;
  readonly submitting: boolean;
  readonly isAttaching: boolean;
  readonly updateReply: (patch: Partial<SavedReply>) => void;
  readonly boxRef: RefObject<HTMLDivElement | null>;
  readonly accountId: string | undefined;
  readonly placesPictures: boolean;
}): { readonly files: ComposerFiles; readonly handleText: (next: WrittenText) => void } {
  const { draftKey, saved, written, isAttaching, updateReply, boxRef, placesPictures } = options;
  const { attachments, previousIds } = saved;
  useEffect(() => rememberFiles(attachments), [attachments]);
  const accepted = findAcceptedFiles(options.accountId);

  const placeIn = (box: HTMLElement | null, added: ReadonlyArray<AttachedFileItem>) => {
    const isStillShown = box !== null && box === boxRef.current;
    if (!placesPictures || !isStillShown) return;
    const pictures = added.filter(isPicture);
    rememberFiles(pictures);
    insertPictures(
      box,
      pictures.map(({ id }) => id),
    );
  };
  const handleAttach = (picked: ReadonlyArray<PickedFile>) => {
    const files = keepAccepted(picked, accepted);
    if (options.submitting || files.length === 0) return;
    const id = saved.id ?? newDraftId("reply");
    const box = boxRef.current;
    void attachFiles({ id, previousIds, attachments }, files, {
      keepDraft: () => updateReply({ id }),
      addFiles: (added) => {
        saved.addFiles(id, added);
        placeIn(box, added);
      },
    });
  };
  const handleText = (next: WrittenText) => {
    const attached = readReply(draftKey).attachments;
    updateReply({ ...toDraftText(next), attachments: matchAttachments(attached, written, next) });
  };
  return {
    files: {
      attached: attachments,
      isAttaching,
      accepted,
      onAttach: handleAttach,
      onChange: (next) => updateReply({ attachments: next }),
    },
    handleText,
  };
}
