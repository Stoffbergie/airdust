import { toast } from "@ui-sdk/react/toast";
import { Bold, Italic, Link2, Paperclip, Underline } from "lucide-react";
import { useRef, useState } from "react";

import {
  createAttachmentFromFile,
  INITIAL_DRAFTS,
  MODE_OPTIONS,
  wrapSelection,
  type ComposeMode,
  type FormatKind,
  type ModeDraft,
} from "../lib/composeHelpers.ts";
import { TIDEWELL_CHANNELS } from "../lib/mockChatData.ts";
import type { AttachedFileItem } from "../lib/workspaceTypes.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { AttachmentChip } from "./ui/attachment-chip.tsx";
import { OverlayShell } from "./ui/overlay-shell.tsx";
import { SegmentedTabs } from "./ui/segmented-tabs.tsx";

interface ComposeModalProps {
  readonly onPostToChannel: (
    channelId: string,
    body: string,
    attachments: ReadonlyArray<AttachedFileItem>,
  ) => void;
  readonly onSaveAgentDraft: (
    target: string,
    subject: string,
    body: string,
    attachments: ReadonlyArray<AttachedFileItem>,
  ) => void;
  readonly onClose: () => void;
}

function ComposeTargetFields({
  mode,
  current,
  onChange,
}: {
  readonly mode: ComposeMode;
  readonly current: ModeDraft;
  readonly onChange: (patch: Partial<ModeDraft>) => void;
}) {
  return (
    <>
      <label className="flex items-center gap-3 border-b border-hairline py-2 text-[13px]">
        <span className="w-14 shrink-0 text-ink-muted">{mode === "teams" ? "Channel" : "To"}</span>
        {mode === "teams" ? (
          <select
            value={current.target}
            onChange={(event) => onChange({ target: event.target.value })}
            className="min-w-0 flex-1 cursor-pointer border-0 bg-transparent font-medium text-ink outline-none"
          >
            {TIDEWELL_CHANNELS.map((ch) => (
              <option key={ch.id} value={ch.id}>
                {ch.name} · Tidewell
              </option>
            ))}
          </select>
        ) : (
          <input
            type="text"
            value={current.target}
            onChange={(event) => onChange({ target: event.target.value })}
            placeholder="Recipient name or email..."
            className="min-w-0 flex-1 border-0 bg-transparent text-ink outline-none"
          />
        )}
      </label>

      {mode !== "teams" && (
        <label className="flex items-center gap-3 border-b border-hairline py-2 text-[13px]">
          <span className="w-14 shrink-0 text-ink-muted">Subject</span>
          <input
            type="text"
            value={current.subject}
            onChange={(event) => onChange({ subject: event.target.value })}
            placeholder="Subject..."
            className="min-w-0 flex-1 border-0 bg-transparent font-medium text-ink outline-none"
          />
        </label>
      )}
    </>
  );
}

function ComposeFooter({
  mode,
  canSend,
  onFormat,
  onAttachClick,
  onCancel,
  onSend,
}: {
  readonly mode: ComposeMode;
  readonly canSend: boolean;
  readonly onFormat: (kind: FormatKind) => void;
  readonly onAttachClick: () => void;
  readonly onCancel: () => void;
  readonly onSend: () => void;
}) {
  const iconCls =
    "inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] hover:bg-surface-hover hover:text-ink";
  return (
    <footer className="flex items-center justify-between border-t border-hairline bg-surface-subtle px-4 py-3">
      <div className="inline-flex items-center gap-0.5 text-ink-secondary">
        <button
          type="button"
          aria-label="Bold"
          onClick={() => onFormat("bold")}
          className={iconCls}
        >
          <Bold size={14} strokeWidth={2.1} />
        </button>
        <button
          type="button"
          aria-label="Italic"
          onClick={() => onFormat("italic")}
          className={iconCls}
        >
          <Italic size={14} strokeWidth={2.1} />
        </button>
        <button
          type="button"
          aria-label="Underline"
          onClick={() => onFormat("underline")}
          className={iconCls}
        >
          <Underline size={14} strokeWidth={2.1} />
        </button>
        <button
          type="button"
          aria-label="Insert link"
          onClick={() => onFormat("link")}
          className={iconCls}
        >
          <Link2 size={14} strokeWidth={2} />
        </button>
        <button type="button" aria-label="Attach file" onClick={onAttachClick} className={iconCls}>
          <Paperclip size={14} strokeWidth={2} />
        </button>
      </div>

      <div className="inline-flex items-center gap-2">
        <ActionButton tone="secondary" size="md" onClick={onCancel}>
          Cancel
        </ActionButton>
        <ActionButton tone="primary" size="md" disabled={!canSend} onClick={onSend}>
          <span>{mode === "agent" ? "Save draft" : "Send"}</span>
          <span className="text-[11px] opacity-65">⌘↩</span>
        </ActionButton>
      </div>
    </footer>
  );
}

function ComposeAttachmentsRow({
  attachments,
  onRemove,
}: {
  readonly attachments: ReadonlyArray<AttachedFileItem>;
  readonly onRemove: (id: string) => void;
}) {
  if (attachments.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-wrap items-center gap-2 pb-3">
      {attachments.map((file) => (
        <AttachmentChip
          key={file.id}
          name={file.name}
          size={file.size}
          onRemove={() => onRemove(file.id)}
        />
      ))}
    </div>
  );
}

export function ComposeModal({ onPostToChannel, onSaveAgentDraft, onClose }: ComposeModalProps) {
  const [mode, setMode] = useState<ComposeMode>("email");
  const [drafts, setDrafts] = useState<Record<ComposeMode, ModeDraft>>(INITIAL_DRAFTS);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const nextAttachId = useRef(0);
  const current = drafts[mode];
  const canSend = current.target.trim().length > 0 && current.body.trim().length > 0;

  const updateCurrent = (patch: Partial<ModeDraft>) => {
    setDrafts((prev) => ({ ...prev, [mode]: { ...prev[mode], ...patch } }));
  };

  const handleFormat = (kind: FormatKind) => {
    const el = textareaRef.current;
    const { nextBody, nextPos } = wrapSelection(
      current.body,
      el?.selectionStart ?? current.body.length,
      el?.selectionEnd ?? current.body.length,
      kind,
    );
    updateCurrent({ body: nextBody });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(nextPos, nextPos);
    });
  };

  const handleSend = () => {
    if (!canSend) return;
    if (mode === "teams") onPostToChannel(current.target, current.body.trim(), current.attachments);
    else if (mode === "agent") {
      onSaveAgentDraft(current.target, current.subject, current.body.trim(), current.attachments);
    } else toast(`Sent to ${current.target}`);
    onClose();
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file === undefined) return;
    nextAttachId.current += 1;
    updateCurrent({
      attachments: [...current.attachments, createAttachmentFromFile(file, nextAttachId.current)],
    });
    event.target.value = "";
  };

  return (
    <OverlayShell onClose={onClose} title="New message" widthClass="w-[620px]">
      <header className="flex h-[52px] items-center justify-between border-b border-hairline bg-surface-subtle px-4">
        <SegmentedTabs
          value={mode}
          onChange={setMode}
          options={MODE_OPTIONS}
          ariaLabel="Compose channel"
          size="sm"
        />
        <span className="text-[12px] text-ink-muted">
          {mode === "teams" ? "Posting to Tidewell Teams" : "Sending as dirk@tidewell.co"}
        </span>
      </header>
      <div className="px-5 py-2">
        <ComposeTargetFields mode={mode} current={current} onChange={updateCurrent} />
        <textarea
          ref={textareaRef}
          rows={5}
          aria-label="Message body"
          value={current.body}
          onChange={(event) => updateCurrent({ body: event.target.value })}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
              event.preventDefault();
              handleSend();
            }
          }}
          className="mt-3 w-full resize-none border-0 bg-transparent text-[14px] leading-[1.6] text-ink outline-none"
        />
        <input ref={fileInputRef} type="file" className="hidden" onChange={handleFileChange} />
        <ComposeAttachmentsRow
          attachments={current.attachments}
          onRemove={(id) =>
            updateCurrent({ attachments: current.attachments.filter((item) => item.id !== id) })
          }
        />
      </div>
      <ComposeFooter
        mode={mode}
        canSend={canSend}
        onFormat={handleFormat}
        onAttachClick={() => fileInputRef.current?.click()}
        onCancel={onClose}
        onSend={handleSend}
      />
    </OverlayShell>
  );
}
