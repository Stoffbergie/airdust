import type { ConversationMember, Message, MessageMention } from "@teamdust/contracts";
import Link from "@tiptap/extension-link";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import {
  AtSign,
  Bold,
  Code,
  Italic,
  List,
  Paperclip,
  SendHorizontal,
  Strikethrough,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

interface MessageComposerProps {
  readonly placeholder: string;
  readonly members: ReadonlyArray<ConversationMember>;
  readonly replyTo: Message | null;
  readonly onClearReplyTo: () => void;
  readonly onSend: (payload: {
    readonly html: string;
    readonly mentions: ReadonlyArray<MessageMention>;
  }) => Promise<boolean>;
  readonly onSendAttachment?: (file: {
    readonly fileName: string;
    readonly mimeType: string;
    readonly dataBase64: string;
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

export function MessageComposer({
  placeholder,
  members,
  replyTo,
  onClearReplyTo,
  onSend,
  onSendAttachment,
}: MessageComposerProps) {
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [isEmpty, setIsEmpty] = useState(true);
  const [mentionPickerOpen, setMentionPickerOpen] = useState(false);
  const [mentions, setMentions] = useState<ReadonlyArray<MessageMention>>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const submitRef = useRef<() => void>(() => {});

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: false,
      }),
      Link.configure({
        openOnClick: false,
        autolink: true,
      }),
    ],
    onUpdate: ({ editor: current }) => {
      setIsEmpty(current.getText().trim().length === 0);
    },
    editorProps: {
      attributes: {
        "aria-label": placeholder,
      },
      handleKeyDown: (_view, event) => {
        if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
          event.preventDefault();
          submitRef.current();
          return true;
        }
        return false;
      },
    },
  });

  const handleSubmit = async () => {
    if (editor === null || sending) return;
    if (editor.getText().trim().length === 0) return;
    const html = editor.getHTML();
    setSending(true);
    setSendError(null);
    const ok = await onSend({ html, mentions });
    setSending(false);
    if (ok) {
      editor.commands.clearContent();
      setMentions([]);
      onClearReplyTo();
    } else {
      setSendError("Message failed to send. Your draft was kept.");
    }
  };

  useEffect(() => {
    submitRef.current = () => {
      void handleSubmit();
    };
  });

  const insertMention = (member: ConversationMember) => {
    if (editor === null) return;
    editor.chain().focus().insertContent(`@${member.displayName} `).run();
    setMentions((prev) =>
      prev.some((m) => m.mri === member.mri)
        ? prev
        : [...prev, { mri: member.mri, displayName: member.displayName }],
    );
    setMentionPickerOpen(false);
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !onSendAttachment) return;
    setSending(true);
    setSendError(null);
    try {
      const dataBase64 = await readFileAsBase64(file);
      const ok = await onSendAttachment({
        fileName: file.name,
        mimeType: file.type || "application/octet-stream",
        dataBase64,
      });
      if (!ok) setSendError("Attachment failed to upload.");
    } catch {
      setSendError("Could not read selected file.");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="border-t border-[var(--hairline)] bg-[var(--ground)] px-5 py-3">
      {replyTo !== null ? (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-md border-l-2 border-[var(--accent)] bg-[var(--faint)] px-3 py-1.5 text-[12.5px]">
          <div className="min-w-0">
            <span className="font-medium text-[var(--fg)]">
              Replying to {replyTo.fromDisplayName}
            </span>
            <p className="truncate text-[var(--muted)]">{replyTo.plainText}</p>
          </div>
          <button
            type="button"
            onClick={onClearReplyTo}
            aria-label="Cancel quote reply"
            className="rounded p-1 text-[var(--icon)] hover:bg-[var(--soft)]"
          >
            <X className="size-3.5" />
          </button>
        </div>
      ) : null}

      {sendError !== null ? (
        <div className="mb-2 rounded-md bg-[var(--danger)]/10 px-3 py-1.5 text-[12.5px] text-[var(--danger)]">
          {sendError}
        </div>
      ) : null}

      <div className="relative rounded-lg border border-[var(--composer-border)] bg-[var(--composer)] px-3 pt-2.5 pb-2 focus-within:border-[var(--accent)]">
        <div className="tiptap-editor relative">
          {isEmpty ? (
            <span className="pointer-events-none absolute top-0 left-0 text-[14px] leading-[1.48] text-[var(--muted)]">
              {placeholder}
            </span>
          ) : null}
          <EditorContent editor={editor} />
        </div>

        <div className="mt-2 flex items-center justify-between border-t border-[var(--hairline)] pt-1.5">
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => editor?.chain().focus().toggleBold().run()}
              aria-label="Bold"
              className={`rounded p-1.5 text-[var(--icon)] hover:bg-[var(--soft)] ${
                editor?.isActive("bold") ? "bg-[var(--soft)] text-[var(--fg)]" : ""
              }`}
            >
              <Bold className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={() => editor?.chain().focus().toggleItalic().run()}
              aria-label="Italic"
              className={`rounded p-1.5 text-[var(--icon)] hover:bg-[var(--soft)] ${
                editor?.isActive("italic") ? "bg-[var(--soft)] text-[var(--fg)]" : ""
              }`}
            >
              <Italic className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={() => editor?.chain().focus().toggleStrike().run()}
              aria-label="Strikethrough"
              className={`rounded p-1.5 text-[var(--icon)] hover:bg-[var(--soft)] ${
                editor?.isActive("strike") ? "bg-[var(--soft)] text-[var(--fg)]" : ""
              }`}
            >
              <Strikethrough className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={() => editor?.chain().focus().toggleCode().run()}
              aria-label="Inline code"
              className={`rounded p-1.5 text-[var(--icon)] hover:bg-[var(--soft)] ${
                editor?.isActive("code") ? "bg-[var(--soft)] text-[var(--fg)]" : ""
              }`}
            >
              <Code className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={() => editor?.chain().focus().toggleBulletList().run()}
              aria-label="Bullet list"
              className={`rounded p-1.5 text-[var(--icon)] hover:bg-[var(--soft)] ${
                editor?.isActive("bulletList") ? "bg-[var(--soft)] text-[var(--fg)]" : ""
              }`}
            >
              <List className="size-3.5" />
            </button>

            {members.length > 0 ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setMentionPickerOpen((open) => !open)}
                  aria-label="Mention someone"
                  className="rounded p-1.5 text-[var(--icon)] hover:bg-[var(--soft)] hover:text-[var(--fg)]"
                >
                  <AtSign className="size-3.5" />
                </button>
                {mentionPickerOpen ? (
                  <div className="absolute bottom-9 left-0 z-30 w-52 rounded-lg border border-[var(--popover-border)] bg-[var(--popover)] p-1 shadow-[var(--shadow-popover)]">
                    {members.map((member) => (
                      <button
                        key={member.mri}
                        type="button"
                        onClick={() => insertMention(member)}
                        className="flex w-full flex-col rounded px-2.5 py-1.5 text-left hover:bg-[var(--soft)]"
                      >
                        <span className="text-[12.5px] font-medium text-[var(--fg)]">
                          {member.displayName}
                        </span>
                        {member.email ? (
                          <span className="truncate text-[11px] text-[var(--muted)]">
                            {member.email}
                          </span>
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
                  className="hidden"
                  onChange={(event) => void handleFileChange(event)}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  aria-label="Attach file"
                  className="rounded p-1.5 text-[var(--icon)] hover:bg-[var(--soft)] hover:text-[var(--fg)]"
                >
                  <Paperclip className="size-3.5" />
                </button>
              </>
            ) : null}
          </div>

          <button
            type="button"
            disabled={sending}
            onClick={() => void handleSubmit()}
            aria-label="Send message"
            className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 py-1 text-[12.5px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            <SendHorizontal className="size-3.5" />
            Send
          </button>
        </div>
      </div>
    </div>
  );
}
