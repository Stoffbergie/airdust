import { FileText, MessageSquare } from "lucide-react";
import type { ReactNode, RefObject } from "react";

import type { ChannelDetailsView } from "../lib/workspaceTypes.ts";
import { ChatSidePane } from "./ChatSidePane.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { PresenceMark } from "./ui/presence-mark.tsx";

function DetailsSection(props: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section>
      <h4 className="mb-1.5 text-[12px] font-medium text-ink-muted">{props.title}</h4>
      {props.children}
    </section>
  );
}

function PersonRow(props: {
  readonly person: ChannelDetailsView["recentWriters"][number];
  readonly onOpenChat: (chatId: string) => void;
}) {
  const { person } = props;
  const { dmId } = person;
  return (
    <li className="flex h-10 items-center gap-3">
      <span className="relative inline-flex shrink-0">
        <AvatarBadge
          initials={person.initials}
          tint={person.tint}
          avatarUrl={person.avatarUrl}
          size="md"
        />
        <PresenceMark presence={person.presence} />
      </span>
      <span className="min-w-0 flex-1 truncate text-[14px] text-ink">
        {person.isSelf ? "You" : person.name}
      </span>
      {!person.isSelf && dmId !== undefined && (
        <button
          type="button"
          aria-label={`Message ${person.name}`}
          onClick={() => props.onOpenChat(dmId)}
          className="inline-flex h-[30px] w-[30px] shrink-0 cursor-pointer items-center justify-center rounded-[7px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink"
        >
          <MessageSquare size={15} strokeWidth={2} />
        </button>
      )}
    </li>
  );
}

function describeSize(details: ChannelDetailsView): string {
  const { memberCount, sourceLabel } = details;
  if (memberCount === 0) return sourceLabel;
  return `${sourceLabel} · ${memberCount === 1 ? "1 member" : `${String(memberCount)} members`}`;
}

/** What a channel is for, who writes in it and its files. Opened on request. */
export function ChatDetailsInspector(props: {
  readonly details: ChannelDetailsView;
  readonly messageBoxRef: RefObject<HTMLTextAreaElement | null>;
  readonly onOpenChat: (chatId: string) => void;
  readonly onClose: () => void;
}) {
  const { details } = props;
  return (
    <ChatSidePane
      title="Details"
      closeLabel="Close details"
      messageBoxRef={props.messageBoxRef}
      onClose={props.onClose}
    >
      <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
        <div className="text-[14px] leading-[22px]">
          {details.topic.length > 0 && <p className="text-ink">{details.topic}</p>}
          <p className="text-[13px] text-ink-muted">{describeSize(details)}</p>
        </div>
        {details.recentWriters.length > 0 && (
          <DetailsSection title="Recently wrote here">
            <ul>
              {details.recentWriters.map((person) => (
                <PersonRow key={person.id} person={person} onOpenChat={props.onOpenChat} />
              ))}
            </ul>
          </DetailsSection>
        )}
        {details.sharedFiles.length > 0 && (
          <DetailsSection title="Files">
            <ul>
              {details.sharedFiles.map((file) => (
                <li key={file.id} className="flex h-9 items-center gap-3 text-[14px]">
                  <span className="flex w-7 shrink-0 justify-center text-ink-muted">
                    <FileText size={16} strokeWidth={2} aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-ink">{file.name}</span>
                  <span className="shrink-0 text-[12px] text-ink-muted tabular-nums">
                    {file.sizeLabel}
                  </span>
                </li>
              ))}
            </ul>
          </DetailsSection>
        )}
      </div>
    </ChatSidePane>
  );
}
