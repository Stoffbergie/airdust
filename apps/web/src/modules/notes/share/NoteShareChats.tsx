// @effect-diagnostics cryptoRandomUUID:off
import {
  type RefObject,
  type SyntheticEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { ActionButton } from "../../../ui/controls/action-button.tsx";
import { ChatAvatar } from "../../../ui/icons/chat-avatar.tsx";
import { tell } from "../../../window/headerNotices.ts";
import type { ChatChannel, DirectMessageThread } from "../../../workspace/workspaceTypes.ts";
import { checkWhatsAppSetup } from "../../whatsapp/whatsappSending.ts";
import { parseSaved, readRaw, writeRaw } from "../../writing/drafts/draftStorage.ts";
import { hasWords } from "../../writing/drafts/draftText.ts";
import type { NoteText } from "../editor/noteMerge.ts";
import { NoteShareSetup } from "./NoteShareSetup.tsx";
import {
  listShareableChats,
  type NoteSharing,
  pickRecentChats,
  writeChatMessage,
} from "./noteSharing.ts";

type Chat = ChatChannel | DirectMessageThread;

/** Tracks in-flight share requests across panel reopens so the same note cannot be sent twice. */
const pendingShareSends = new Set<string>();
const pendingListeners = new Set<() => void>();
const PENDING_SEND_IDS_STORAGE = "note-share-send-ids";
const MAX_PENDING_SEND_IDS = 50;

function readPendingSendIds(): ReadonlyArray<readonly [string, string]> {
  return Object.entries(
    parseSaved<Readonly<Record<string, string>>>(readRaw(PENDING_SEND_IDS_STORAGE), {}),
  );
}

function writePendingSendIds(entries: ReadonlyArray<readonly [string, string]>): void {
  const capped = entries.slice(-MAX_PENDING_SEND_IDS);
  writeRaw(
    PENDING_SEND_IDS_STORAGE,
    capped.length === 0 ? "" : JSON.stringify(Object.fromEntries(capped)),
  );
}

function resolveShareSendId(sendKey: string): string {
  const entries = readPendingSendIds();
  const existing = entries.find(([key]) => key === sendKey)?.[1];
  if (existing !== undefined) return existing;
  const sendId = crypto.randomUUID();
  writePendingSendIds([...entries, [sendKey, sendId]]);
  return sendId;
}

function forgetShareSendId(sendKey: string): void {
  const entries = readPendingSendIds();
  const next = entries.filter(([key]) => key !== sendKey);
  if (next.length !== entries.length) writePendingSendIds(next);
}

function notifyPendingSends(): void {
  for (const listener of pendingListeners) listener();
}

function subscribePendingSends(listener: () => void): () => void {
  pendingListeners.add(listener);
  return () => {
    pendingListeners.delete(listener);
  };
}

function useIsShareSending(sendKey: string): boolean {
  return useSyncExternalStore(subscribePendingSends, () => pendingShareSends.has(sendKey));
}

interface NoteShareChatsProps {
  readonly noteId: string;
  readonly revision?: number | undefined;
  readonly sharing: NoteSharing;
  readonly readNote: (options?: {
    readonly silent?: boolean;
    readonly revision?: number | undefined;
  }) => Promise<NoteText | undefined>;
}

function isChatAvailable(sharing: NoteSharing, chatId: string): boolean {
  const { channels, directMessages } = listShareableChats(sharing);
  return [...channels, ...directMessages].some(({ id }) => id === chatId);
}

/** Someone's first name. The name of a group or channel stays whole. */
function shortNameOf(chat: Chat): string {
  const isPerson = "isGroup" in chat && !chat.isGroup;
  return isPerson ? (chat.name.split(" ")[0] ?? chat.name) : chat.name;
}

function MessageForm(props: {
  readonly chat: Chat;
  readonly allowSend: boolean;
  readonly sendKey: string;
  readonly isCheckingFiles: boolean;
  readonly onSend: (chat: Chat, words: string) => Promise<void>;
}) {
  const [words, setWords] = useState("");
  const [isStopped, setIsStopped] = useState(false);
  const isSending = useIsShareSending(props.sendKey);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.focus(), []);
  const send = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (props.isCheckingFiles || pendingShareSends.has(props.sendKey)) return;
    pendingShareSends.add(props.sendKey);
    notifyPendingSends();
    try {
      const needsSetup = props.allowSend && (await checkWhatsAppSetup(props.chat.accountId));
      setIsStopped(needsSetup);
      if (!needsSetup) await props.onSend(props.chat, words);
    } finally {
      pendingShareSends.delete(props.sendKey);
      notifyPendingSends();
    }
  };
  return (
    <>
      <form
        onSubmit={(event) => void send(event)}
        className="mx-2.5 mt-1 mb-2 flex h-10 items-center gap-2 rounded-full bg-soft pr-1.5 pl-3.5"
      >
        <input
          ref={inputRef}
          value={words}
          readOnly={isSending}
          aria-label={`Message to ${props.chat.name}`}
          placeholder={`Message to ${shortNameOf(props.chat)}`}
          onChange={(event) => setWords(event.target.value)}
          className="min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-muted"
        />
        <ActionButton type="submit" size="sm" disabled={isSending || props.isCheckingFiles}>
          Send
        </ActionButton>
      </form>
      {isStopped && <NoteShareSetup />}
    </>
  );
}

/** Translates vertical wheel scrolling over the horizontal chat strip so all 12 chats are reachable. */
function useHorizontalWheel(ref: RefObject<HTMLDivElement | null>): void {
  useEffect(() => {
    const row = ref.current;
    if (row === null) return undefined;
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      if (row.scrollWidth <= row.clientWidth) return;
      event.preventDefault();
      row.scrollLeft += event.deltaY;
    };
    row.addEventListener("wheel", onWheel, { passive: false });
    return () => row.removeEventListener("wheel", onWheel);
  }, [ref]);
}

/** The people, groups and channels someone talks to, and a message to go with the note. */
export function NoteShareChats({ noteId, revision, sharing, readNote }: NoteShareChatsProps) {
  const chats = useMemo(() => pickRecentChats(sharing), [sharing]);
  const [picked, setPicked] = useState<Chat>();
  const [hasFiles, setHasFiles] = useState(false);
  const [isCheckingFiles, setIsCheckingFiles] = useState(true);
  const rowRef = useRef<HTMLDivElement>(null);
  const previewSeq = useRef(0);
  useHorizontalWheel(rowRef);
  useEffect(() => {
    const seq = ++previewSeq.current;
    void readNote({ silent: true, revision }).then((note) => {
      if (previewSeq.current !== seq) return;
      if (note !== undefined) setHasFiles(note.blocks.some((block) => block.file !== undefined));
      setIsCheckingFiles(false);
    });
  }, [readNote, revision]);
  const activePicked =
    picked !== undefined && isChatAvailable(sharing, picked.id) ? picked : undefined;
  const pick = (chat: Chat) => {
    const isSame = chat.id === activePicked?.id;
    setPicked(isSame ? undefined : chat);
    if (isSame) return;
    const seq = ++previewSeq.current;
    void readNote({ silent: true }).then((note) => {
      if (previewSeq.current !== seq) return;
      if (note !== undefined) setHasFiles(note.blocks.some((block) => block.file !== undefined));
      setIsCheckingFiles(false);
    });
  };
  const send = async (target: Chat, words: string) => {
    if (!isChatAvailable(sharing, target.id)) {
      setPicked((current) => (current?.id === target.id ? undefined : current));
      tell("This chat is no longer available.");
      return;
    }
    const note = await readNote();
    if (note === undefined) return;
    const payload = writeChatMessage(note, words);
    if (!hasWords(payload.written ?? [])) {
      tell("There is nothing in this note to send.");
      return;
    }
    const sendKey = `${noteId}:${target.id}`;
    const sendId = resolveShareSendId(sendKey);
    const isTaken = await sharing.onSendToChat({
      sendId,
      channelId: target.id,
      isShared: true,
      onRefused: () => forgetShareSendId(sendKey),
      ...payload,
    });
    if (isTaken) {
      forgetShareSendId(sendKey);
      setPicked((current) => (current?.id === target.id ? undefined : current));
    }
  };
  return (
    <>
      <div ref={rowRef} className="flex [scrollbar-width:none] overflow-x-auto px-1 pt-2.5 pb-1">
        {chats.map((chat) => (
          <button
            key={chat.id}
            type="button"
            title={`${chat.name}, ${chat.workspaceName}`}
            aria-pressed={chat.id === activePicked?.id}
            onClick={() => pick(chat)}
            className="flex w-[76px] shrink-0 cursor-pointer flex-col items-center gap-1.5 rounded-[12px] px-1 py-2 text-center text-[12.5px] leading-4 font-medium text-ink outline-none hover:bg-soft focus-visible:bg-soft aria-pressed:bg-soft-strong"
          >
            <ChatAvatar chat={chat} size="tile" />
            <span className="line-clamp-2 w-full break-words">{shortNameOf(chat)}</span>
          </button>
        ))}
      </div>
      {activePicked !== undefined && (
        <>
          <MessageForm
            key={activePicked.id}
            chat={activePicked}
            allowSend={sharing.allowSend}
            sendKey={`${noteId}:${activePicked.id}`}
            isCheckingFiles={isCheckingFiles}
            onSend={send}
          />
          {hasFiles && (
            <p className="mx-2.5 mb-2 px-1 text-[12.5px] text-ink-muted">
              Pictures and files are not sent to a chat.
            </p>
          )}
        </>
      )}
    </>
  );
}
