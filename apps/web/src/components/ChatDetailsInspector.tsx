import { FileText, MessageSquare } from "lucide-react";

import type { ChannelDetailsView } from "../lib/workspaceTypes.ts";
import { AvatarBadge } from "./ui/avatar-badge.tsx";

interface ChatDetailsInspectorProps {
  readonly details: ChannelDetailsView;
  readonly onStartDm: (dmId: string) => void;
}

const PRESENCE_DOT: Record<string, string> = {
  online: "bg-ok",
  idle: "bg-overlap",
  dnd: "bg-danger",
  offline: "bg-ink-faint",
  unknown: "bg-hairline-strong",
};

const PRESENCE_LABEL: Record<string, string> = {
  online: "Active",
  idle: "Away",
  dnd: "Do not disturb",
  offline: "Offline",
  unknown: "",
};

function RecentWritersSection(props: {
  readonly writers: ChannelDetailsView["recentWriters"];
  readonly onStartDm: (dmId: string) => void;
}) {
  if (props.writers.length === 0) return null;
  return (
    <section className="border-t border-hairline pt-4">
      <div className="mb-2 text-[11.5px] font-medium text-ink-muted">Recently wrote here</div>
      <div className="space-y-1">
        {props.writers.map((member) => {
          const statusText = PRESENCE_LABEL[member.presence] ?? "";
          return (
            <div
              key={member.id}
              className="flex items-center justify-between gap-2 rounded-[7px] px-1.5 py-1.5 hover:bg-surface-hover"
            >
              <div className="flex min-w-0 items-center gap-2">
                <div className="relative inline-flex h-6 w-6 shrink-0 items-center justify-center">
                  <AvatarBadge
                    initials={member.initials}
                    tint={member.tint}
                    avatarUrl={member.avatarUrl}
                    size="sm"
                  />
                  {member.presence !== "unknown" && (
                    <span
                      title={statusText}
                      className={`absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full ring-2 ring-[var(--sheet-canvas)] ${
                        PRESENCE_DOT[member.presence] ?? "bg-hairline-strong"
                      }`}
                    />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="truncate text-[12.5px] font-medium text-ink">
                    {member.name}
                    {member.isSelf && (
                      <span className="ml-1 text-[11px] font-normal text-ink-muted">(you)</span>
                    )}
                  </div>
                  {statusText.length > 0 && (
                    <div className="truncate text-[11px] text-ink-muted">{statusText}</div>
                  )}
                </div>
              </div>
              {!member.isSelf && member.dmId !== undefined && (
                <button
                  type="button"
                  aria-label={`Message ${member.name}`}
                  onClick={() => props.onStartDm(member.dmId ?? "")}
                  className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-ink-muted hover:bg-surface-selected hover:text-ink"
                >
                  <MessageSquare size={12.5} />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function formatMemberCount(count: number): string {
  return count === 1 ? "1 member" : `${String(count)} members`;
}

/**
 * Right-side Channel Details inspector matching Doop `05` (268px white sheet sitting below the
 * shared 54px chat header).
 */
export function ChatDetailsInspector({ details, onStartDm }: ChatDetailsInspectorProps) {
  return (
    <aside className="flex w-[268px] shrink-0 flex-col border-l border-hairline bg-[var(--sheet-canvas)] max-[1080px]:absolute max-[1080px]:inset-y-0 max-[1080px]:right-0 max-[1080px]:z-10">
      <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
        <section>
          <div className="text-[11.5px] font-medium text-ink-muted">About</div>
          <div className="mt-1 text-[13.5px] font-semibold text-ink">#{details.name}</div>
          {details.topic.length > 0 && (
            <p className="mt-1 text-[12.5px] leading-[1.45] text-ink-secondary">{details.topic}</p>
          )}
          <div className="mt-1.5 text-[11.5px] text-ink-muted">
            {details.sourceLabel}
            {details.memberCount > 0 && ` · ${formatMemberCount(details.memberCount)}`}
          </div>
        </section>

        <section className="border-t border-hairline pt-4">
          <div className="mb-2 text-[11.5px] font-medium text-ink-muted">Recent files</div>
          {details.sharedFiles.length === 0 ? (
            <div className="text-[12px] text-ink-muted">No recent files.</div>
          ) : (
            <div className="space-y-1.5">
              {details.sharedFiles.map((file) => (
                <div
                  key={file.id}
                  className="flex items-center gap-2 rounded-[8px] border border-hairline bg-surface-subtle px-2.5 py-2"
                >
                  <FileText size={14} className="shrink-0 text-ink-secondary" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] font-medium text-ink">{file.name}</div>
                    {file.sizeLabel.length > 0 && (
                      <div className="text-[11px] text-ink-muted">{file.sizeLabel}</div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <RecentWritersSection writers={details.recentWriters} onStartDm={onStartDm} />
      </div>
    </aside>
  );
}
