import type { ConversationMember, Message, MessageMention } from "@teamdust/contracts";
import Link from "@tiptap/extension-link";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import {
  AtSignIcon,
  BoldIcon,
  CodeIcon,
  ItalicIcon,
  ListIcon,
  PaperclipIcon,
  StrikethroughIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "./ui/button.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { ICON } from "./ui/icons.tsx";

interface MessageComposerProps {
  readonly placeholder: string;
  readonly members: ReadonlyArray<ConversationMember>;
  readonly replyTo: Message | null;
  readonly compact?: boolean;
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
  compact = false,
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
      setIsEmpty(true);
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

  const handleFilePick = async (event: React.ChangeEvent<HTMLInputElement>) => {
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
      if (!ok) setSendError(`Could not upload ${file.name}.`);
    } catch {
      setSendError(`Could not read ${file.name}.`);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className={compact ? "px-4 pt-2 pb-4" : "px-reader pt-2 pb-5"}>
      {sendError !== null ? (
        <div className="mb-2 rounded-row bg-soft px-3.5 py-2 text-label text-danger">
          {sendError}
        </div>
      ) : null}

      <div className="relative rounded-composer border border-composer-border bg-composer shadow-popover">
        {replyTo !== null ? (
          <div className="flex items-center justify-between gap-2 border-b border-composer-divider px-4 py-2 text-label">
            <div className="min-w-0 border-l-2 border-hairline-strong pl-2.5">
              <span className="font-medium text-fg">Replying to {replyTo.fromDisplayName}</span>
              <p className="truncate text-secondary">{replyTo.plainText}</p>
            </div>
            <IconButton label="Cancel quote reply" size="header" onClick={onClearReplyTo}>
              <XIcon {...ICON} />
            </IconButton>
          </div>
        ) : null}

        <div className="tiptap-editor relative px-4 pt-3.5 pb-2.5">
          {isEmpty ? (
            <span className="pointer-events-none absolute top-3.5 left-4 text-body text-secondary">
              {placeholder}
            </span>
          ) : null}
          <EditorContent editor={editor} />
        </div>

        <div className="flex items-center justify-between border-t border-composer-divider px-2.5 py-2">
          <div className="flex items-center gap-0.5">
            <IconButton
              label="Bold"
              size="header"
              active={editor?.isActive("bold") ?? false}
              onClick={() => editor?.chain().focus().toggleBold().run()}
            >
              <BoldIcon size={15} strokeWidth={2.2} />
            </IconButton>
            <IconButton
              label="Italic"
              size="header"
              active={editor?.isActive("italic") ?? false}
              onClick={() => editor?.chain().focus().toggleItalic().run()}
            >
              <ItalicIcon size={15} strokeWidth={2.2} />
            </IconButton>
            <IconButton
              label="Strikethrough"
              size="header"
              active={editor?.isActive("strike") ?? false}
              onClick={() => editor?.chain().focus().toggleStrike().run()}
            >
              <StrikethroughIcon size={15} strokeWidth={2.2} />
            </IconButton>
            <IconButton
              label="Inline code"
              size="header"
              active={editor?.isActive("code") ?? false}
              onClick={() => editor?.chain().focus().toggleCode().run()}
            >
              <CodeIcon size={15} strokeWidth={2.2} />
            </IconButton>
            <IconButton
              label="Bullet list"
              size="header"
              active={editor?.isActive("bulletList") ?? false}
              onClick={() => editor?.chain().focus().toggleBulletList().run()}
            >
              <ListIcon size={15} strokeWidth={2.2} />
            </IconButton>

            {members.length > 0 ? (
              <div className="relative">
                <IconButton
                  label="Mention someone"
                  size="header"
                  active={mentionPickerOpen}
                  onClick={() => setMentionPickerOpen((open) => !open)}
                >
                  <AtSignIcon size={15} strokeWidth={2.2} />
                </IconButton>
                {mentionPickerOpen ? (
                  <div className="absolute bottom-full left-0 z-30 mb-1.5 w-56 rounded-popover border border-popover-border bg-popover p-1.5 shadow-popover">
                    {members.map((member) => (
                      <button
                        key={member.mri}
                        type="button"
                        onClick={() => insertMention(member)}
                        className="flex h-8 w-full items-center truncate rounded-row px-2.5 text-left text-label text-fg hover:bg-popover-chosen"
                      >
                        {member.displayName}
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
                  onChange={(event) => void handleFilePick(event)}
                />
                <IconButton
                  label="Attach file"
                  size="header"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <PaperclipIcon size={15} strokeWidth={2.2} />
                </IconButton>
              </>
            ) : null}
          </div>

          <Button
            tone="soft"
            disabled={sending || isEmpty}
            onClick={() => void handleSubmit()}
            className="h-header-button px-3.5 text-label"
          >
            Send
          </Button>
        </div>
      </div>
    </div>
  );
}
