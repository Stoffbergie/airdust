import type { Account, ConversationMember, Message, MessageMention } from "@teamdust/contracts";
import { parseTabularPayload } from "@teamdust/shared/developerPayloads";
import {
  formatFileSize,
  injectTeamsMentionMarkup,
  MAX_ATTACHMENT_BYTES,
} from "@teamdust/shared/messageFormat";
import { sanitizeExternalUrl } from "@teamdust/shared/richMessage";
import Link from "@tiptap/extension-link";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import {
  AlertTriangleIcon,
  AtSignIcon,
  BoldIcon,
  CodeIcon,
  FileIcon,
  HeadingIcon,
  ItalicIcon,
  ListIcon,
  PaperclipIcon,
  QuoteIcon,
  SquareCodeIcon,
  StrikethroughIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";

import { clearComposerDraft, loadComposerDraft, saveComposerDraft } from "../lib/drafts.ts";
import { Button } from "./ui/button.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { ICON, MARKER_ICON } from "./ui/icons.tsx";

interface StagedAttachment {
  readonly id: string;
  readonly file: File;
  readonly fileName: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly previewUrl: string | null;
}

export interface MessageComposerHandle {
  readonly addFiles: (files: ReadonlyArray<File>) => void;
  readonly focus: () => void;
  readonly restoreDraft: (draft: {
    readonly html: string;
    readonly subject?: string | null | undefined;
    readonly mentions?: ReadonlyArray<MessageMention> | undefined;
  }) => void;
}

export interface SendRejection {
  readonly clientMessageId: string;
  readonly message: string;
}

interface MessageComposerProps {
  readonly ref?: React.Ref<MessageComposerHandle>;
  readonly draftKey: string;
  readonly placeholder: string;
  readonly members: ReadonlyArray<ConversationMember>;
  readonly replyTo: Message | null;
  readonly sendingAccount?: Account | null | undefined;
  readonly sendingAccountColor?: string | undefined;
  readonly accountMismatch?: boolean | undefined;
  readonly compact?: boolean;
  readonly allowSubject?: boolean;
  readonly onClearReplyTo: () => void;
  readonly onTyping?: () => void;
  readonly onRestoreReplyTo?: ((message: Message) => void) | undefined;
  readonly onEditLastMessage?: (() => void) | undefined;
  readonly onSend: (payload: {
    readonly html: string;
    readonly plainText: string;
    readonly mentions: ReadonlyArray<MessageMention>;
    readonly subject?: string | undefined;
    readonly immediate?: boolean | undefined;
  }) => Promise<SendRejection | null>;
  readonly onDismissPending?: ((clientMessageId: string) => void) | undefined;
  readonly onSendAttachment?: (file: {
    readonly fileName: string;
    readonly mimeType: string;
    readonly dataBase64: string;
    readonly caption?: string | undefined;
  }) => Promise<boolean>;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error("Could not read attachment"));
    reader.readAsDataURL(file);
  });
}

function extensionForMime(mimeType: string): string {
  if (mimeType === "image/jpeg") return "jpg";
  if (mimeType === "image/webp") return "webp";
  if (mimeType === "image/gif") return "gif";
  if (mimeType === "image/avif") return "avif";
  return "png";
}

function normalizeAttachmentName(file: File, index: number): string {
  const existing = file.name.trim();
  if (existing.length > 0 && existing.toLowerCase() !== "image.png") return existing;
  const ext = extensionForMime(file.type || "image/png");
  const stamp = new Date()
    .toISOString()
    .replace(/[-:.TZ]/g, "")
    .slice(0, 14);
  return `screenshot-${stamp}${index > 0 ? `-${index + 1}` : ""}.${ext}`;
}

function detectInlineMentionQuery(editorTextBeforeCursor: string): {
  readonly query: string;
  readonly charsToDelete: number;
} | null {
  const match = /(?:^|[\s([{"'])@([^\s@]{0,32})$/.exec(editorTextBeforeCursor);
  if (!match) return null;
  const query = match[1] ?? "";
  return { query, charsToDelete: query.length + 1 };
}

export function MessageComposer({
  ref,
  draftKey,
  placeholder,
  members,
  replyTo,
  sendingAccount,
  sendingAccountColor,
  accountMismatch = false,
  compact = false,
  allowSubject = false,
  onClearReplyTo,
  onTyping,
  onRestoreReplyTo,
  onEditLastMessage,
  onSend,
  onDismissPending,
  onSendAttachment,
}: MessageComposerProps) {
  const initialDraft = useMemo(() => loadComposerDraft(draftKey), [draftKey]);

  const [uploading, setUploading] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [isEmpty, setIsEmpty] = useState(() => (initialDraft?.text.trim().length ?? 0) === 0);
  const [subject, setSubject] = useState(() => initialDraft?.subject ?? "");
  const [subjectVisible, setSubjectVisible] = useState(
    () => (initialDraft?.subject.trim().length ?? 0) > 0,
  );
  const [mentionPickerOpen, setMentionPickerOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionHighlight, setMentionHighlight] = useState(0);
  const [mentions, setMentions] = useState<ReadonlyArray<MessageMention>>(
    () => initialDraft?.mentions ?? [],
  );
  const [stagedFiles, setStagedFiles] = useState<ReadonlyArray<StagedAttachment>>([]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const submitRef = useRef<() => void>(() => {});
  const onTypingRef = useRef<(() => void) | undefined>(onTyping);
  const mentionsRef = useRef<ReadonlyArray<MessageMention>>(mentions);
  const subjectRef = useRef(subject);
  const subjectVisibleRef = useRef(subjectVisible);
  const stagedFilesRef = useRef<ReadonlyArray<StagedAttachment>>(stagedFiles);
  const draftKeyRef = useRef(draftKey);
  const replyToRef = useRef<Message | null>(replyTo);
  const mountedRef = useRef(true);
  const editLastRef = useRef<(() => void) | undefined>(onEditLastMessage);
  const mentionPickerRef = useRef({
    open: false,
    filtered: [] as ReadonlyArray<ConversationMember>,
    highlight: 0,
    insert: (_member: ConversationMember) => {},
    close: () => {},
  });

  useEffect(() => {
    onTypingRef.current = onTyping;
  }, [onTyping]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    mentionsRef.current = mentions;
  }, [mentions]);

  useEffect(() => {
    subjectRef.current = subject;
  }, [subject]);

  useEffect(() => {
    subjectVisibleRef.current = subjectVisible;
  }, [subjectVisible]);

  useEffect(() => {
    stagedFilesRef.current = stagedFiles;
  }, [stagedFiles]);

  useEffect(() => {
    draftKeyRef.current = draftKey;
  }, [draftKey]);

  useEffect(() => {
    replyToRef.current = replyTo;
  }, [replyTo]);

  useEffect(() => {
    editLastRef.current = onEditLastMessage;
  }, [onEditLastMessage]);

  useEffect(() => {
    return () => {
      for (const item of stagedFilesRef.current) {
        if (item.previewUrl !== null) URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  const stageIncomingFiles = useCallback((files: ReadonlyArray<File>) => {
    if (files.length === 0) return;
    const accepted: Array<StagedAttachment> = [];
    const oversized: Array<string> = [];
    files.forEach((file, index) => {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        oversized.push(file.name || "file");
        return;
      }
      const mimeType = file.type || "application/octet-stream";
      const fileName = normalizeAttachmentName(file, index);
      const previewUrl = mimeType.startsWith("image/") ? URL.createObjectURL(file) : null;
      accepted.push({
        id: `${Date.now()}-${index}-${fileName}`,
        file,
        fileName,
        mimeType,
        sizeBytes: file.size,
        previewUrl,
      });
    });
    if (oversized.length > 0) {
      setSendError(
        `${oversized.join(", ")} exceeds the ${formatFileSize(MAX_ATTACHMENT_BYTES)} attachment limit.`,
      );
    } else {
      setSendError(null);
    }
    if (accepted.length > 0) {
      setStagedFiles((prev) => [...prev, ...accepted]);
    }
  }, []);

  const removeStagedFile = (id: string) => {
    setStagedFiles((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  };

  const persistDraft = useCallback(
    (
      html: string,
      text: string,
      nextSubject: string,
      nextMentions: ReadonlyArray<MessageMention>,
    ) => {
      saveComposerDraft(draftKey, {
        html,
        text,
        subject: nextSubject,
        mentions: nextMentions,
        updatedAt: Date.now(),
      });
    },
    [draftKey],
  );

  const filteredMembers = useMemo(() => {
    if (mentionQuery === null || mentionQuery.trim().length === 0) return members;
    const q = mentionQuery.trim().toLowerCase();
    return members.filter(
      (member) =>
        member.displayName.toLowerCase().includes(q) ||
        (member.email?.toLowerCase().includes(q) ?? false),
    );
  }, [members, mentionQuery]);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: false,
      }),
      Link.configure({
        openOnClick: false,
        autolink: true,
        linkOnPaste: false,
      }),
    ],
    content: initialDraft?.html ?? "",
    onUpdate: ({ editor: current }) => {
      const text = current.getText();
      const empty = text.trim().length === 0;
      setIsEmpty(empty);
      if (!empty) onTypingRef.current?.();
      persistDraft(current.getHTML(), text, subjectRef.current, mentionsRef.current);

      if (members.length > 0) {
        const { from } = current.state.selection;
        const textBefore = current.state.doc.textBetween(Math.max(0, from - 40), from, "\n", "\0");
        const detected = detectInlineMentionQuery(textBefore);
        if (detected !== null) {
          setMentionQuery(detected.query);
          setMentionPickerOpen(true);
          setMentionHighlight(0);
        } else if (mentionQuery !== null) {
          setMentionQuery(null);
          setMentionPickerOpen(false);
        }
      }
    },
    editorProps: {
      attributes: {
        "aria-label": placeholder,
      },
      handlePaste: (view, event) => {
        const clipboard = event.clipboardData;
        if (!clipboard) return false;
        if (onSendAttachment && !accountMismatch) {
          const imageFiles: Array<File> = [];
          for (const item of Array.from(clipboard.items)) {
            if (item.kind === "file" && item.type.startsWith("image/")) {
              const file = item.getAsFile();
              if (file) imageFiles.push(file);
            }
          }
          if (imageFiles.length === 0) {
            for (const file of Array.from(clipboard.files)) {
              if (file.type.startsWith("image/")) imageFiles.push(file);
            }
          }
          if (imageFiles.length > 0) {
            event.preventDefault();
            stageIncomingFiles(imageFiles);
            return true;
          }
        }

        const plain = clipboard.getData("text/plain");
        if (plain.length === 0) return false;

        const { selection } = view.state;
        const inCodeBlock = selection.$from.parent.type.name === "codeBlock";
        if (!inCodeBlock && !selection.empty) {
          const trimmed = plain.trim();
          if (!trimmed.includes("\n") && !trimmed.includes(" ")) {
            const safeUrl = sanitizeExternalUrl(trimmed);
            const linkMark = view.state.schema.marks.link;
            if (safeUrl !== null && linkMark !== undefined) {
              event.preventDefault();
              view.dispatch(
                view.state.tr.addMark(
                  selection.from,
                  selection.to,
                  linkMark.create({ href: safeUrl }),
                ),
              );
              return true;
            }
          }
        }

        if (!inCodeBlock) {
          const tabular = parseTabularPayload(plain, null, { strictAutoDetect: true });
          const codeBlockType = view.state.schema.nodes.codeBlock;
          if (tabular !== null && codeBlockType !== undefined) {
            event.preventDefault();
            const normalized = plain.replaceAll("\r\n", "\n").replaceAll("\r", "\n").trim();
            const node = codeBlockType.create(
              { language: tabular.delimiter },
              view.state.schema.text(normalized),
            );
            view.dispatch(view.state.tr.replaceSelectionWith(node).scrollIntoView());
            return true;
          }
        }

        return false;
      },
      handleKeyDown: (view, event) => {
        const picker = mentionPickerRef.current;
        if (picker.open && picker.filtered.length > 0) {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setMentionHighlight((prev) => (prev + 1) % picker.filtered.length);
            return true;
          }
          if (event.key === "ArrowUp") {
            event.preventDefault();
            setMentionHighlight(
              (prev) => (prev - 1 + picker.filtered.length) % picker.filtered.length,
            );
            return true;
          }
          if (event.key === "Enter" || event.key === "Tab") {
            event.preventDefault();
            const chosen = picker.filtered[picker.highlight] ?? picker.filtered[0];
            if (chosen) picker.insert(chosen);
            return true;
          }
          if (event.key === "Escape") {
            event.preventDefault();
            picker.close();
            return true;
          }
        }
        if (
          event.key === "ArrowUp" &&
          !event.shiftKey &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.altKey &&
          view.state.doc.textContent.trim().length === 0 &&
          !subjectVisibleRef.current &&
          stagedFilesRef.current.length === 0 &&
          editLastRef.current !== undefined
        ) {
          event.preventDefault();
          editLastRef.current();
          return true;
        }
        if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
          event.preventDefault();
          submitRef.current();
          return true;
        }
        return false;
      },
    },
  });

  useImperativeHandle(
    ref,
    () => ({
      addFiles: (files) => stageIncomingFiles(files),
      focus: () => {
        editor?.commands.focus("end");
      },
      restoreDraft: (draft) => {
        if (editor !== null) {
          if (editor.isEmpty) {
            editor.commands.setContent(draft.html);
          } else {
            editor.commands.insertContentAt(0, draft.html);
          }
          editor.commands.focus("end");
          const restoredText = editor.getText();
          setIsEmpty(restoredText.trim().length === 0);
          const nextSubject =
            subjectRef.current.trim().length > 0 ? subjectRef.current : (draft.subject ?? "");
          const nextMentions = [
            ...mentionsRef.current,
            ...(draft.mentions ?? []).filter(
              (m) => !mentionsRef.current.some((existing) => existing.mri === m.mri),
            ),
          ];
          setSubject(nextSubject);
          setSubjectVisible(nextSubject.trim().length > 0);
          setMentions(nextMentions);
          persistDraft(editor.getHTML(), restoredText, nextSubject, nextMentions);
        }
      },
    }),
    [editor, persistDraft, stageIncomingFiles],
  );

  const insertMention = useCallback(
    (member: ConversationMember) => {
      if (editor === null) return;
      const { from } = editor.state.selection;
      const textBefore = editor.state.doc.textBetween(Math.max(0, from - 40), from, "\n", "\0");
      const detected = detectInlineMentionQuery(textBefore);
      if (detected !== null) {
        editor
          .chain()
          .focus()
          .deleteRange({ from: from - detected.charsToDelete, to: from })
          .insertContent(`@${member.displayName} `)
          .run();
      } else {
        editor.chain().focus().insertContent(`@${member.displayName} `).run();
      }
      setMentions((prev) => {
        const next = prev.some((m) => m.mri === member.mri)
          ? prev
          : [...prev, { mri: member.mri, displayName: member.displayName }];
        persistDraft(editor.getHTML(), editor.getText(), subjectRef.current, next);
        return next;
      });
      setMentionQuery(null);
      setMentionPickerOpen(false);
    },
    [editor, persistDraft],
  );

  useEffect(() => {
    mentionPickerRef.current = {
      open: mentionPickerOpen,
      filtered: filteredMembers,
      highlight: mentionHighlight,
      insert: insertMention,
      close: () => {
        setMentionQuery(null);
        setMentionPickerOpen(false);
      },
    };
  }, [filteredMembers, insertMention, mentionHighlight, mentionPickerOpen]);

  const handleSubmit = async () => {
    if (editor === null || uploading || accountMismatch) return;
    const plainText = editor.getText().trim();
    const hasText = plainText.length > 0;
    const hasFiles = stagedFiles.length > 0;
    if (!hasText && !hasFiles) return;

    setSendError(null);
    let textSendPromise: Promise<SendRejection | null> | null = null;
    let sentDraft: {
      readonly draftKey: string;
      readonly rawHtml: string;
      readonly plainText: string;
      readonly mentions: ReadonlyArray<MessageMention>;
      readonly subject: string;
      readonly replyTo: Message | null;
    } | null = null;
    if (hasText) {
      const originalDraftKey = draftKey;
      const rawHtml = editor.getHTML();
      const currentMentions = mentions;
      const mentionProcessed = injectTeamsMentionMarkup(rawHtml, currentMentions);
      const currentSubject = allowSubject && subjectVisible ? subject.trim() : "";
      const currentReplyTo = replyTo;
      sentDraft = {
        draftKey: originalDraftKey,
        rawHtml,
        plainText,
        mentions: currentMentions,
        subject: currentSubject,
        replyTo: currentReplyTo,
      };
      editor.commands.clearContent();
      setIsEmpty(true);
      setSubject("");
      setSubjectVisible(false);
      setMentions([]);
      clearComposerDraft(originalDraftKey);
      onClearReplyTo();
      textSendPromise = onSend({
        html: mentionProcessed.html,
        plainText,
        mentions: mentionProcessed.activeMentions,
        ...(currentSubject.length > 0 ? { subject: currentSubject } : {}),
        ...(hasFiles ? { immediate: true } : {}),
      });
    }

    if (hasFiles && onSendAttachment) {
      setUploading(true);
      let failedIndex = -1;
      for (let i = 0; i < stagedFiles.length; i += 1) {
        const item = stagedFiles[i]!;
        try {
          const dataBase64 = await readFileAsBase64(item.file);
          const ok = await onSendAttachment({
            fileName: item.fileName,
            mimeType: item.mimeType,
            dataBase64,
          });
          if (!ok) {
            failedIndex = i;
            break;
          }
        } catch {
          failedIndex = i;
          break;
        }
      }
      if (mountedRef.current) {
        if (failedIndex >= 0) {
          const failed = stagedFiles[failedIndex]!;
          for (const sent of stagedFiles.slice(0, failedIndex)) {
            if (sent.previewUrl !== null) URL.revokeObjectURL(sent.previewUrl);
          }
          setStagedFiles(stagedFiles.slice(failedIndex));
          setUploading(false);
          setSendError(`Could not upload ${failed.fileName}.`);
        } else {
          for (const item of stagedFiles) {
            if (item.previewUrl !== null) URL.revokeObjectURL(item.previewUrl);
          }
          setStagedFiles([]);
          setUploading(false);
        }
      }
    }

    if (textSendPromise !== null) {
      const rejection = await textSendPromise;
      if (rejection !== null && sentDraft !== null) {
        const stillOnSameComposer =
          mountedRef.current && draftKeyRef.current === sentDraft.draftKey;
        if (
          stillOnSameComposer &&
          !editor.isDestroyed &&
          editor.getText().trim().length === 0 &&
          subjectRef.current.trim().length === 0
        ) {
          setSendError(rejection.message);
          editor.commands.setContent(sentDraft.rawHtml);
          setMentions(sentDraft.mentions);
          setIsEmpty(false);
          if (sentDraft.subject.length > 0) {
            setSubject(sentDraft.subject);
            setSubjectVisible(true);
          }
          if (
            sentDraft.replyTo !== null &&
            (replyToRef.current === null || replyToRef.current.id === sentDraft.replyTo.id)
          ) {
            onRestoreReplyTo?.(sentDraft.replyTo);
          }
          saveComposerDraft(sentDraft.draftKey, {
            html: sentDraft.rawHtml,
            text: sentDraft.plainText,
            subject: sentDraft.subject,
            mentions: sentDraft.mentions,
            updatedAt: Date.now(),
          });
          onDismissPending?.(rejection.clientMessageId);
        }
      }
    }
  };

  useEffect(() => {
    submitRef.current = () => {
      void handleSubmit();
    };
  });

  const handleFilePick = (event: React.ChangeEvent<HTMLInputElement>) => {
    const picked = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = "";
    if (picked.length === 0 || !onSendAttachment || accountMismatch) return;
    stageIncomingFiles(picked);
  };

  const handleSubjectChange = (nextSubject: string) => {
    setSubject(nextSubject);
    if (editor !== null) {
      persistDraft(editor.getHTML(), editor.getText(), nextSubject, mentionsRef.current);
    }
  };

  const canSend = !uploading && !accountMismatch && (!isEmpty || stagedFiles.length > 0);

  return (
    <div className={compact ? "px-4 pt-2 pb-4" : "px-reader pt-2 pb-5"}>
      {accountMismatch ? (
        <div
          role="alert"
          className="mb-2 flex items-center gap-2 rounded-row border border-danger/30 bg-danger/10 px-3.5 py-2 text-label text-danger"
        >
          <AlertTriangleIcon size={14} strokeWidth={2.2} className="shrink-0" />
          <span>
            Account mismatch: this conversation belongs to a different account than the active
            session. Sending is disabled.
          </span>
        </div>
      ) : null}

      {sendError !== null ? (
        <div
          role="alert"
          className="mb-2 flex items-center justify-between gap-2 rounded-row bg-soft px-3.5 py-2 text-label text-danger"
        >
          <span>{sendError}</span>
          <IconButton label="Dismiss error" size="small" onClick={() => setSendError(null)}>
            <XIcon size={14} strokeWidth={2.2} />
          </IconButton>
        </div>
      ) : null}

      <div className="relative rounded-field border border-hairline-strong bg-field transition-colors duration-120 focus-within:border-muted">
        {sendingAccount !== null && sendingAccount !== undefined ? (
          <div className="flex items-center gap-1.5 border-b border-hairline px-4 py-2">
            <span
              className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-hairline-strong bg-chip px-2.5 py-0.5 text-meta text-fg-read"
              title={`Sending as ${sendingAccount.displayName} (${sendingAccount.upn})`}
            >
              <span
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: sendingAccountColor ?? "var(--fg)" }}
              />
              <span className="truncate">
                Sending as{" "}
                <strong className="font-medium text-fg">{sendingAccount.displayName}</strong> (
                {sendingAccount.upn})
              </span>
            </span>
          </div>
        ) : null}

        {replyTo !== null ? (
          <div className="flex items-center justify-between gap-2 border-b border-hairline px-4 py-2 text-label">
            <div className="min-w-0 border-l border-hairline-strong pl-2.5">
              <span className="font-medium text-fg">Replying to {replyTo.fromDisplayName}</span>
              <p className="truncate text-secondary">{replyTo.plainText}</p>
            </div>
            <IconButton label="Cancel quote reply" size="small" onClick={onClearReplyTo}>
              <XIcon {...ICON} />
            </IconButton>
          </div>
        ) : null}

        {allowSubject && subjectVisible ? (
          <div className="flex items-center gap-2 border-b border-hairline px-4 py-2">
            <input
              type="text"
              value={subject}
              onChange={(event) => handleSubjectChange(event.target.value)}
              placeholder="Add a subject"
              aria-label="Post subject"
              className="min-w-0 flex-1 select-text bg-transparent text-ui font-semibold text-fg outline-none placeholder:font-normal placeholder:text-secondary"
            />
            <IconButton
              label="Remove subject"
              size="small"
              onClick={() => {
                setSubjectVisible(false);
                handleSubjectChange("");
              }}
            >
              <XIcon size={14} strokeWidth={2.2} />
            </IconButton>
          </div>
        ) : null}

        {stagedFiles.length > 0 ? (
          <div
            data-staged-attachments=""
            className="flex flex-wrap gap-2 border-b border-hairline px-4 py-2.5"
          >
            {stagedFiles.map((att) => (
              <div
                key={att.id}
                className="flex items-center gap-2 rounded-row border border-hairline-strong bg-soft/75 py-1.5 pr-1.5 pl-2"
              >
                {att.previewUrl !== null ? (
                  <img
                    src={att.previewUrl}
                    alt={att.fileName}
                    className="size-10 shrink-0 rounded-clip object-cover"
                  />
                ) : (
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-clip bg-chip text-icon">
                    <FileIcon size={15} strokeWidth={2.2} />
                  </span>
                )}
                <div className="min-w-0 max-w-44">
                  <div className="truncate text-label font-medium text-fg">{att.fileName}</div>
                  <div className="tabular text-meta text-secondary">
                    {formatFileSize(att.sizeBytes)}
                  </div>
                </div>
                <IconButton
                  label={`Remove ${att.fileName}`}
                  size="small"
                  onClick={() => removeStagedFile(att.id)}
                >
                  <XIcon {...MARKER_ICON} />
                </IconButton>
              </div>
            ))}
          </div>
        ) : null}

        <div className="tiptap-editor relative px-4 pt-3.5 pb-2.5">
          {isEmpty ? (
            <span className="pointer-events-none absolute top-3.5 left-4 text-body text-secondary">
              {stagedFiles.length > 0 ? "Add a caption (optional)..." : placeholder}
            </span>
          ) : null}
          <EditorContent editor={editor} />
        </div>

        <div className="flex items-center justify-between border-t border-hairline px-2.5 py-2">
          <div className="flex items-center gap-0.5">
            {allowSubject ? (
              <IconButton
                label={subjectVisible ? "Hide post subject" : "Add post subject"}
                size="small"
                active={subjectVisible}
                onClick={() => setSubjectVisible((visible) => !visible)}
              >
                <HeadingIcon size={15} strokeWidth={2.2} />
              </IconButton>
            ) : null}
            <IconButton
              label="Bold"
              size="small"
              active={editor?.isActive("bold") ?? false}
              onClick={() => editor?.chain().focus().toggleBold().run()}
            >
              <BoldIcon size={15} strokeWidth={2.2} />
            </IconButton>
            <IconButton
              label="Italic"
              size="small"
              active={editor?.isActive("italic") ?? false}
              onClick={() => editor?.chain().focus().toggleItalic().run()}
            >
              <ItalicIcon size={15} strokeWidth={2.2} />
            </IconButton>
            <IconButton
              label="Strikethrough"
              size="small"
              active={editor?.isActive("strike") ?? false}
              onClick={() => editor?.chain().focus().toggleStrike().run()}
            >
              <StrikethroughIcon size={15} strokeWidth={2.2} />
            </IconButton>
            <IconButton
              label="Inline code"
              size="small"
              active={editor?.isActive("code") ?? false}
              onClick={() => editor?.chain().focus().toggleCode().run()}
            >
              <CodeIcon size={15} strokeWidth={2.2} />
            </IconButton>
            <IconButton
              label="Code block"
              size="small"
              active={editor?.isActive("codeBlock") ?? false}
              onClick={() => editor?.chain().focus().toggleCodeBlock().run()}
            >
              <SquareCodeIcon size={15} strokeWidth={2.2} />
            </IconButton>
            <IconButton
              label="Blockquote"
              size="small"
              active={editor?.isActive("blockquote") ?? false}
              onClick={() => editor?.chain().focus().toggleBlockquote().run()}
            >
              <QuoteIcon size={15} strokeWidth={2.2} />
            </IconButton>
            <IconButton
              label="Bullet list"
              size="small"
              active={editor?.isActive("bulletList") ?? false}
              onClick={() => editor?.chain().focus().toggleBulletList().run()}
            >
              <ListIcon size={15} strokeWidth={2.2} />
            </IconButton>

            {members.length > 0 ? (
              <div className="relative">
                <IconButton
                  label="Mention someone"
                  size="small"
                  active={mentionPickerOpen}
                  onClick={() => {
                    setMentionQuery(null);
                    setMentionPickerOpen((open) => !open);
                  }}
                >
                  <AtSignIcon size={15} strokeWidth={2.2} />
                </IconButton>
                {mentionPickerOpen && filteredMembers.length > 0 ? (
                  <div
                    role="listbox"
                    aria-label="Mention suggestions"
                    data-mention-picker=""
                    className="absolute bottom-full left-0 z-30 mb-1.5 w-60 animate-popover-in rounded-popover border border-popover-border bg-popover p-1.5 shadow-popover"
                  >
                    {filteredMembers.map((member, idx) => (
                      <button
                        key={member.mri}
                        type="button"
                        role="option"
                        aria-selected={idx === mentionHighlight}
                        onClick={() => insertMention(member)}
                        className={`flex h-8 w-full items-center justify-between gap-2 rounded-row px-2.5 text-left text-label text-fg ${
                          idx === mentionHighlight ? "bg-popover-chosen" : "hover:bg-popover-chosen"
                        }`}
                      >
                        <span className="truncate font-medium">{member.displayName}</span>
                        {member.email ? (
                          <span className="truncate text-meta text-secondary">{member.email}</span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            {onSendAttachment ? (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={handleFilePick}
                />
                <IconButton
                  label="Attach file"
                  size="small"
                  disabled={uploading || accountMismatch}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <PaperclipIcon size={15} strokeWidth={2.2} />
                </IconButton>
              </>
            ) : null}
          </div>

          <Button
            tone="soft"
            size="small"
            disabled={!canSend}
            onClick={() => void handleSubmit()}
            className="px-3.5"
          >
            Send
          </Button>
        </div>
      </div>
    </div>
  );
}
