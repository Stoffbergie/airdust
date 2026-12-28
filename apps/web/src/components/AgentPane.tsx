import { Search } from "lucide-react";
import type { ReactNode } from "react";

import type { AgentChange, ChatSourceId } from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/chatSources";

import type { AccountGroup } from "../lib/accountGroups.ts";
import { canChangeAccess } from "../lib/agentAccess.ts";
import { formatPastTime } from "../lib/pastTime.ts";
import type { AgentConnection, AgentDraftDetailView, NavSection } from "../lib/workspaceTypes.ts";
import { AgentAccounts } from "./AgentAccounts.tsx";
import { AppIcon } from "./ui/account-icons.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { SectionNavIcon } from "./ui/source-icons.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

type Activity = AgentConnection["activity"][number];

/** What a person can change or open from the pane of an agent. */
export interface AgentPaneActions {
  readonly onChange: (change: AgentChange) => void;
  readonly canOpenActivity: (entry: Activity) => boolean;
  readonly onNavigate: (section: NavSection, targetId?: string, channelId?: string) => void;
}

function PaneSection(props: { readonly heading: string; readonly children: ReactNode }) {
  return (
    <section className="mt-7 first:mt-0">
      <h3 className="mb-1 text-[13px] leading-[18px] font-medium text-ink-muted">
        {props.heading}
      </h3>
      {props.children}
    </section>
  );
}

function PaneRow(props: {
  readonly icon: ReactNode;
  readonly name: string | undefined;
  readonly text: string;
  /** Which of the two gets shorter when there is too little room for both. */
  readonly shortens: "name" | "text";
  readonly time: string;
  readonly onOpen: (() => void) | undefined;
}) {
  const isNameKept = props.shortens === "text";
  return (
    <button
      type="button"
      disabled={props.onOpen === undefined}
      onClick={props.onOpen}
      className="-mx-2.5 flex h-[42px] w-[calc(100%+20px)] items-center gap-3 rounded-[9px] px-2.5 text-left text-[14.5px] leading-5 enabled:cursor-pointer enabled:hover:bg-surface-hover"
    >
      <span className="flex w-6 shrink-0 justify-center text-ink-muted">{props.icon}</span>
      <span className="flex min-w-0 flex-1 items-baseline gap-3">
        {props.name !== undefined && (
          <span
            className={`truncate font-semibold text-ink ${isNameKept ? "max-w-[70%] shrink-0" : ""}`}
          >
            {props.name}
          </span>
        )}
        <span className={`text-ink-muted ${isNameKept ? "truncate" : "shrink-0"}`}>
          {props.text}
        </span>
      </span>
      <span className="shrink-0 text-[13px] text-ink-muted tabular-nums">{props.time}</span>
    </button>
  );
}

function draftSource(draft: AgentDraftDetailView): "mail" | ChatSourceId {
  const [app] = draft.accountId.split(":");
  if (isChatSource(app)) return app;
  return draft.kind === "chat" ? "teams" : "mail";
}

function WaitingDraft(props: {
  readonly draft: AgentDraftDetailView;
  readonly onOpen: () => void;
}) {
  const { draft } = props;
  const [person] = draft.toRecipients;
  const text = [...draft.bodyParagraphs, draft.closingText].join(" ").trim();
  const time =
    draft.createdTime === "Just now" && draft.createdAt !== undefined
      ? formatPastTime(draft.createdAt)
      : draft.createdTime;
  const icon =
    person === undefined ? (
      <AppIcon source={draftSource(draft)} size={20} />
    ) : (
      <AvatarBadge
        size="sm"
        initials={person.initials}
        tint={person.tint}
        avatarUrl={person.avatarUrl}
        senderEmail={person.email}
      />
    );
  return (
    <PaneRow
      icon={icon}
      name={draft.channelName ?? person?.name ?? draft.subject}
      text={text}
      shortens="text"
      time={time}
      onOpen={props.onOpen}
    />
  );
}

function ActivityIcon({ source, targetSection }: Activity) {
  if (source !== undefined) return <AppIcon source={source} size={20} />;
  if (targetSection === "agents") return <Search size={17} strokeWidth={1.85} />;
  return <SectionNavIcon id={targetSection} size={17} strokeWidth={1.85} />;
}

function Abilities(props: {
  readonly heading: string;
  readonly canDraft: boolean;
  readonly isDisabled: boolean;
  readonly onChangeDrafting: (canDraft: boolean) => void;
}) {
  const rowClass =
    "flex min-h-[46px] items-center justify-between gap-3 border-b border-hairline text-[14.5px] leading-5 text-ink last:border-b-0";
  return (
    <PaneSection heading={props.heading}>
      <div className={rowClass}>
        <span>Write drafts for you</span>
        <ToggleSwitch
          size="sm"
          label="Write drafts for you"
          checked={props.canDraft}
          disabled={props.isDisabled}
          onChange={props.onChangeDrafting}
        />
      </div>
      <div className={rowClass}>
        <span>Send, change or delete</span>
        <span className="text-[13.5px] text-ink-muted">Only you</span>
      </div>
    </PaneSection>
  );
}

/** What waits for the person, what an agent can read and do, and what it did lately. */
export function AgentPane(props: {
  readonly agent: AgentConnection;
  readonly groups: ReadonlyArray<AccountGroup>;
  readonly drafts: ReadonlyArray<AgentDraftDetailView>;
  readonly actions: AgentPaneActions;
}) {
  const { agent, drafts, actions } = props;
  const isDisabled = !canChangeAccess(agent);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-6 pb-8">
      {agent.isAltered && !agent.revoked && (
        <p className="mb-7 text-[14.5px] leading-[22px] text-ink">
          This connection was changed outside Airdust, so it can read nothing. Connect the app
          again.
        </p>
      )}
      {drafts.length > 0 && (
        <PaneSection heading="Waiting for you">
          {drafts.map((draft) => (
            <WaitingDraft
              key={draft.id}
              draft={draft}
              onOpen={() => actions.onNavigate("inbox", draft.inboxId)}
            />
          ))}
        </PaneSection>
      )}
      <PaneSection heading={agent.revoked ? "Could read" : "Can read"}>
        <AgentAccounts
          groups={props.groups}
          allowedIds={agent.rights.read}
          isDisabled={isDisabled}
          onChange={(accountIds, enabled) =>
            actions.onChange({ right: "read", accountIds, enabled })
          }
        />
      </PaneSection>
      <Abilities
        heading={agent.revoked ? "Could do" : "Can do"}
        canDraft={agent.rights.draft.length > 0}
        isDisabled={isDisabled}
        onChangeDrafting={(canDraft) => actions.onChange({ level: canDraft ? "draft" : "read" })}
      />
      {agent.activity.length > 0 && (
        <PaneSection heading="Lately">
          {agent.activity.map((entry) => (
            <PaneRow
              key={entry.id}
              icon={<ActivityIcon {...entry} />}
              name={entry.title}
              text={entry.description}
              shortens={entry.title === undefined ? "text" : "name"}
              time={formatPastTime(entry.at)}
              onOpen={
                actions.canOpenActivity(entry)
                  ? () =>
                      actions.onNavigate(
                        entry.targetSection,
                        entry.targetInboxId,
                        entry.targetChannelId,
                      )
                  : undefined
              }
            />
          ))}
        </PaneSection>
      )}
    </div>
  );
}
