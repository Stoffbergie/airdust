import {
  Calendar,
  CheckSquare,
  FileText,
  Inbox,
  MessageSquare,
  PanelLeft,
  Search,
  Settings,
  Sparkles,
  SquarePen,
} from "lucide-react";

import { formatMonthLabel } from "../../lib/inboxItems.ts";
import type { useAirdustWorkspace } from "../../lib/useAirdustWorkspace.ts";
import type { InboxItem } from "../../lib/workspaceTypes.ts";
import { AvatarBadge } from "../ui/avatar-badge.tsx";
import { SourceBrandIcon } from "../ui/source-brand-icon.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

interface FirstRunAppPreviewProps {
  readonly ws: Workspace;
  readonly variant: "look" | "clear";
  readonly isExpanding?: boolean | undefined;
}

const BASE_NAV_ITEMS = [
  { id: "inbox", label: "Inbox", icon: Inbox },
  { id: "chats", label: "Chats", icon: MessageSquare },
  { id: "calendar", label: "Calendar", icon: Calendar },
  { id: "notes", label: "Notes", icon: FileText },
] as const;

const REMINDERS_NAV_ITEM = { id: "reminders", label: "Reminders", icon: CheckSquare } as const;
const AGENTS_NAV_ITEM = { id: "agents", label: "Agents", icon: Sparkles } as const;

function navBadgeCount(id: string, inboxCount: number, reminderCount: number): string {
  if (id === "inbox" && inboxCount > 0) return String(inboxCount);
  if (id === "reminders" && reminderCount > 0) return String(reminderCount);
  return "";
}

function previewCalendarDay(item: InboxItem): string | undefined {
  return item.calendarDayNum !== undefined ? String(item.calendarDayNum) : item.calendarDay;
}

function PreviewSidebar({ ws }: { readonly ws: Workspace }) {
  const mailAccounts = ws.accounts.filter(
    (account) => account.source === "mail" && account.enabled,
  );
  const inboxCount = ws.snapshot?.openInboxCount ?? ws.inboxItems.length;
  const reminderCount = ws.reminders.filter((reminder) => !reminder.completed).length;
  const navItems = [
    ...BASE_NAV_ITEMS,
    ...(ws.reminders.length > 0 ? [REMINDERS_NAV_ITEM] : []),
    AGENTS_NAV_ITEM,
  ];
  return (
    <aside className="airdust-sidebar first-run-preview-sidebar">
      <div className="first-run-preview-bar">
        <span className="first-run-preview-lights">
          <i style={{ background: "var(--tl-red)" }} />
          <i style={{ background: "var(--tl-yellow)" }} />
          <i style={{ background: "var(--tl-green)" }} />
        </span>
        <span className="first-run-preview-tools">
          <Settings size={15} />
          <PanelLeft size={15} />
        </span>
      </div>
      <nav className="first-run-preview-nav">
        {navItems.map(({ id, label, icon: Icon }) => {
          const isInbox = id === "inbox";
          const count = navBadgeCount(id, inboxCount, reminderCount);
          return (
            <div key={id} className={`first-run-preview-nav-item ${isInbox ? "is-active" : ""}`}>
              <span>
                <Icon size={15} strokeWidth={1.6} />
                {label}
              </span>
              {count !== "" && <small>{count}</small>}
            </div>
          );
        })}
      </nav>
      {mailAccounts.length > 0 && (
        <div className="first-run-preview-accounts">
          <div className="first-run-preview-label">Accounts</div>
          {mailAccounts.slice(0, 4).map((account) => (
            <div key={account.id} className="first-run-preview-account">
              <SourceBrandIcon kind="mail" size={14} />
              <span>{account.label || account.displayName || account.address}</span>
            </div>
          ))}
        </div>
      )}
    </aside>
  );
}

function PreviewList({ ws }: { readonly ws: Workspace }) {
  const rows = ws.inboxItems.slice(0, 9);
  return (
    <section className="first-run-preview-list">
      <header className="first-run-preview-list-head">
        <strong>Inbox</strong>
        <span>
          <Search size={15} />
          <SquarePen size={15} />
        </span>
      </header>
      <div className="first-run-preview-rows">
        {rows.length === 0 ? (
          <div className="first-run-preview-empty">Your inbox is clear.</div>
        ) : (
          rows.map((item, index) => (
            <div
              key={item.id}
              className={`first-run-preview-row ${index === 0 ? "is-selected" : ""} ${item.unread ? "is-unread" : ""}`}
            >
              <AvatarBadge
                kind={item.kind}
                initials={item.initials}
                tint={item.tint}
                avatarUrl={item.avatarUrl}
                senderEmail={item.senderEmail}
                calendarDay={previewCalendarDay(item)}
                calendarMonth={formatMonthLabel(item.eventStartAt)}
                size="md"
              />
              <div className="first-run-preview-row-body">
                <div className="first-run-preview-row-top">
                  <b>{item.sender}</b>
                  <time>{item.time}</time>
                </div>
                <div className="first-run-preview-row-sub">{item.title || item.snippet}</div>
              </div>
            </div>
          ))
        )}
      </div>
    </section>
  );
}

function PreviewDetail({ ws }: { readonly ws: Workspace }) {
  const first = ws.inboxItems[0];
  return (
    <main className="first-run-preview-detail">
      <div className="first-run-preview-detail-bar" />
      {first === undefined ? (
        <div className="first-run-preview-detail-empty">
          <strong>All caught up</strong>
          <span>New mail, chats and calendar invites will land here.</span>
        </div>
      ) : (
        <div className="first-run-preview-detail-card">
          <h2>{first.title}</h2>
          <div className="first-run-preview-detail-meta">
            <AvatarBadge
              kind={first.kind}
              initials={first.initials}
              tint={first.tint}
              avatarUrl={first.avatarUrl}
              senderEmail={first.senderEmail}
              calendarDay={previewCalendarDay(first)}
              calendarMonth={formatMonthLabel(first.eventStartAt)}
              size="md"
            />
            <div>
              <strong>{first.sender}</strong>
              <small>{first.senderEmail ?? first.account}</small>
            </div>
            <time>{first.time}</time>
          </div>
          <p>{first.snippet}</p>
        </div>
      )}
    </main>
  );
}

/** Miniature live-themed preview of Airdust rendered with real app tokens and live workspace data. */
export function FirstRunAppPreview({ ws, variant, isExpanding = false }: FirstRunAppPreviewProps) {
  const shellClass = `first-run-preview-shell is-${variant} ${isExpanding ? "is-expanding" : ""}`;
  return (
    <div className={shellClass} aria-hidden="true">
      <div className="first-run-preview-window">
        <PreviewSidebar ws={ws} />
        <PreviewList ws={ws} />
        <PreviewDetail ws={ws} />
      </div>
    </div>
  );
}
