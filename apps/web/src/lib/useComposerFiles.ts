import { type RefObject, useEffect, useRef } from "react";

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
import { insertPicturesAt, selectionIn } from "./writtenEditing.ts";

/** The files on the message, and how to add or remove some. */
export interface ComposerFiles {
  readonly attached: ReadonlyArray<AttachedFileItem>;
  readonly isAttaching: boolean;
  /** Whether pictures stand in the text instead of under it. */
  readonly placesPictures: boolean;
  readonly accepted?: AcceptedFiles | undefined;
  readonly onAttach: (files: ReadonlyArray<PickedFile>) => void;
  readonly onChange: (files: ReadonlyArray<AttachedFileItem>) => void;
}

/** Remembers where pictures go that are still being read, in the order they were pasted. */
function useWaitingPlaces() {
  const placesRef = useRef<ReadonlyArray<Range | undefined>>([]);
  return {
    add: (place: Range | undefined) => {
      placesRef.current = [...placesRef.current, place];
    },
    remove: (place: Range | undefined) => {
      placesRef.current = placesRef.current.filter((waiting) => waiting !== place);
    },
    listAfter: (place: Range | undefined): ReadonlyArray<Range> =>
      placesRef.current
        .slice(placesRef.current.indexOf(place) + 1)
        .filter((waiting) => waiting !== undefined),
  };
}

/** Puts the cursor behind the selected words, so that a picture does not take their place. */
function leaveSelection(box: HTMLElement | null): void {
  if (box !== null && selectionIn(box) !== undefined) window.getSelection()?.collapseToEnd();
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
  const waitingPlaces = useWaitingPlaces();

  const placeIn = (
    box: HTMLElement | null,
    added: ReadonlyArray<AttachedFileItem>,
    place: Range | undefined,
  ) => {
    const isStillShown = box !== null && box === boxRef.current;
    if (!placesPictures || !isStillShown) return;
    const attachedIds = new Set(readReply(draftKey).attachments.map(({ id }) => id));
    const pictures = added.filter((file) => isPicture(file) && attachedIds.has(file.id));
    rememberFiles(pictures);
    insertPicturesAt(box, pictures, place, waitingPlaces.listAfter(place));
  };
  const handleAttach = (picked: ReadonlyArray<PickedFile>) => {
    const files = keepAccepted(picked, accepted);
    if (options.submitting || files.length === 0) return;
    const id = saved.id ?? newDraftId("reply");
    const box = boxRef.current;
    if (placesPictures && files.some(isPicture)) leaveSelection(box);
    const place = box === null ? undefined : selectionIn(box)?.cloneRange();
    waitingPlaces.add(place);
    void attachFiles({ id, previousIds, attachments }, files, {
      keepDraft: () => updateReply({ id }),
      addFiles: (added) => {
        saved.addFiles(id, added);
        placeIn(box, added, place);
      },
    }).finally(() => waitingPlaces.remove(place));
  };
  const handleText = (next: WrittenText) => {
    const attached = readReply(draftKey).attachments;
    updateReply({ ...toDraftText(next), attachments: matchAttachments(attached, written, next) });
  };
  return {
    files: {
      attached: attachments,
      isAttaching,
      placesPictures,
      accepted,
      onAttach: handleAttach,
      onChange: (next) => updateReply({ attachments: next }),
    },
    handleText,
  };
}
