import { Copy, File, Link, Share } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { writeNoteAddress } from "../lib/notes/noteAddress.ts";
import type { NoteText } from "../lib/notes/noteMerge.ts";
import { saveNoteAsPdf } from "../lib/notes/notePrint.ts";
import { type NoteSharing, pickRecentChats, toSharedText } from "../lib/notes/noteSharing.ts";
import { showFailure } from "../lib/notices.ts";
import { NoteShareChats } from "./NoteShareChats.tsx";
import { HoverGlide } from "./ui/hover-glide.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { PopPanel } from "./ui/pop-panel.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

const SAID_FOR_MS = 1400;
let latestCopySeq = 0;

interface NoteShareProps {
  readonly noteId: string;
  readonly revision?: number | undefined;
  readonly sharing: NoteSharing;
  /** Gets the note as it is now, or nothing when it cannot be read. */
  readonly readNote: (options?: {
    readonly silent?: boolean;
    readonly revision?: number | undefined;
  }) => Promise<NoteText | undefined>;
}

/** One way to share, which says for a moment that it worked. */
function ShareChoice(props: {
  readonly label: string;
  readonly doneLabel?: string;
  readonly icon: ReactNode;
  readonly onPick: () => Promise<boolean>;
}) {
  const [isDone, setIsDone] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  useEffect(() => {
    if (!isDone) return undefined;
    const timer = window.setTimeout(() => setIsDone(false), SAID_FOR_MS);
    return () => window.clearTimeout(timer);
  }, [isDone]);
  const pick = async () => {
    if (isBusy) return;
    setIsBusy(true);
    try {
      setIsDone(await props.onPick());
    } finally {
      setIsBusy(false);
    }
  };
  return (
    <button
      type="button"
      disabled={isBusy}
      onClick={() => void pick()}
      className="flex h-[38px] w-full cursor-pointer items-center gap-3 rounded-[9px] px-2.5 text-left text-[14px] font-medium text-ink outline-none disabled:cursor-default disabled:opacity-60 [&:focus-visible:not(:hover)]:bg-soft"
    >
      <span className="inline-flex w-[18px] shrink-0 justify-center text-ink-muted">
        {props.icon}
      </span>
      <span aria-live="polite">{isDone ? props.doneLabel : props.label}</span>
    </button>
  );
}

function Divider() {
  return <hr className="mx-2.5 my-1.5 border-0 border-t border-hairline-strong" />;
}

/** Gives a note to people and channels, to a new mail or to the clipboard. */
export function NoteShare({ noteId, revision, sharing, readNote }: NoteShareProps) {
  const [isOpen, setIsOpen] = useState(false);
  const openSeqRef = useRef(0);
  useEffect(
    () => () => {
      openSeqRef.current += 1;
    },
    [],
  );
  const changeOpen = (next: boolean) => {
    openSeqRef.current += 1;
    setIsOpen(next);
  };
  const hasChats = pickRecentChats(sharing).length > 0;
  const mail = async () => {
    const opened = openSeqRef.current;
    const note = await readNote();
    if (note === undefined || openSeqRef.current !== opened) return false;
    changeOpen(false);
    await sharing.onSendAsMail(noteId, note);
    return false;
  };
  const copyToClipboard = async (text: string, seq: number): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(text);
      return seq === latestCopySeq;
    } catch (error) {
      showFailure(error, "Could not copy to the clipboard");
      return false;
    }
  };
  const copyText = async () => {
    const seq = ++latestCopySeq;
    const opened = openSeqRef.current;
    const note = await readNote();
    if (note === undefined || seq !== latestCopySeq || openSeqRef.current !== opened) return false;
    return copyToClipboard(toSharedText(note), seq);
  };
  const copyLink = () => copyToClipboard(writeNoteAddress(noteId), ++latestCopySeq);
  const savePdf = async () => {
    const note = await readNote();
    return note !== undefined && saveNoteAsPdf(noteId, note);
  };
  return (
    <PopPanel
      label="Share this note"
      align="end"
      className="w-[324px] p-1.5"
      isOpen={isOpen}
      onOpenChange={changeOpen}
      trigger={
        <IconButton label="Share">
          <Share size={17} strokeWidth={1.6} />
        </IconButton>
      }
    >
      {hasChats && (
        <>
          <NoteShareChats
            noteId={noteId}
            revision={revision}
            sharing={sharing}
            readNote={readNote}
          />
          <Divider />
        </>
      )}
      <div className="relative isolate">
        <HoverGlide rows="button" className="rounded-[9px] bg-soft" />
        <ShareChoice
          label="Send as mail"
          icon={<SourceBrandIcon kind="mail" size={18} />}
          onPick={mail}
        />
        <Divider />
        <ShareChoice
          label="Copy link"
          doneLabel="Copied"
          icon={<Link size={17} strokeWidth={1.7} />}
          onPick={copyLink}
        />
        <ShareChoice
          label="Copy text"
          doneLabel="Copied"
          icon={<Copy size={17} strokeWidth={1.7} />}
          onPick={copyText}
        />
        <ShareChoice
          label="Export as PDF"
          doneLabel="Saved to Downloads"
          icon={<File size={17} strokeWidth={1.7} />}
          onPick={savePdf}
        />
      </div>
    </PopPanel>
  );
}
