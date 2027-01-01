import type { AgentChange, ChatSourceId } from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/accounts/chatSources";

import { formatPastTime } from "../../ui/behaviour/pastTime.ts";
import { AppIcon } from "../../ui/icons/account-icons.tsx";
import { AvatarBadge } from "../../ui/icons/avatar-badge.tsx";
import { SettingGroup } from "../../ui/setting-row.tsx";
import type {
  AgentConnection,
  AgentDraftDetailView,
  JumpPlace,
} from "../../workspace/workspaceTypes.ts";
import { type AccountGroup, joinSideCalendars } from "../accounts/accountGroups.ts";
import { canChangeAccess } from "./agentAccess.ts";
import { AgentActivity } from "./AgentActivity.tsx";
import { summarizeReach } from "./agentReach.ts";
import { AgentReach } from "./AgentReach.tsx";
import { SuggestedIcon } from "./SuggestedIcon.tsx";

type Activity = AgentConnection["activity"][number];

/** What a person can change or open from the pane of an agent. */
export interface AgentPaneActions {
  readonly onChange: (change: AgentChange) => void;
  readonly onSetIcon: (icon: AgentConnection["icon"]) => void;
  readonly canOpenActivity: (entry: Activity) => boolean;
  readonly onNavigate: (section: JumpPlace, targetId?: string, channelId?: string) => void;
}

function draftSource(draft: AgentDraftDetailView): "mail" | "calendar" | ChatSourceId {
  if (draft.kind === "event") return "calendar";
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
    <button
      type="button"
      onClick={props.onOpen}
      className="-mx-2.5 flex h-[42px] w-[calc(100%+20px)] cursor-pointer items-center gap-3 rounded-[9px] px-2.5 text-left text-[14.5px] leading-5 hover:bg-surface-hover"
    >
      <span className="flex w-6 shrink-0 justify-center">{icon}</span>
      <span className="flex min-w-0 flex-1 items-baseline gap-3">
        <span className="max-w-[70%] shrink-0 truncate font-semibold text-ink">
          {draft.channelName ??
            (draft.kind === "event" ? draft.subject : person?.name) ??
            draft.subject}
        </span>
        <span className="truncate text-ink-muted">{text}</span>
      </span>
      <span className="shrink-0 text-[13px] text-ink-muted tabular-nums">{time}</span>
    </button>
  );
}

function Rights(props: {
  readonly agent: AgentConnection;
  readonly groups: ReadonlyArray<AccountGroup>;
  readonly onChange: (change: AgentChange) => void;
}) {
  const { agent, onChange } = props;
  const groups = joinSideCalendars(props.groups);
  const { rights } = agent;
  const { title, detail } = summarizeReach(rights, groups);
  const note = agent.revoked
    ? "Nothing now. It does nothing until you restore its access."
    : `${title}. ${detail}`;
  return (
    <SettingGroup heading="What it can reach" note={note}>
      <div className="px-4">
        <AgentReach
          rights={rights}
          groups={groups}
          isDisabled={!canChangeAccess(agent)}
          onChange={onChange}
        />
      </div>
    </SettingGroup>
  );
}

/** What an agent may do, what of it waits for the person, and what it did lately. */
export function AgentPane(props: {
  readonly agent: AgentConnection;
  readonly groups: ReadonlyArray<AccountGroup>;
  readonly drafts: ReadonlyArray<AgentDraftDetailView>;
  readonly actions: AgentPaneActions;
}) {
  const { agent, drafts, actions } = props;
  return (
    <>
      {agent.isAltered && !agent.revoked && (
        <p className="mb-7 text-[14.5px] leading-[22px] text-ink">
          This connection was changed outside Airdust, so it can read nothing. Connect the app
          again.
        </p>
      )}
      <SuggestedIcon agent={agent} onSetIcon={actions.onSetIcon} />
      {drafts.length > 0 && (
        <SettingGroup heading="Waiting for you">
          <div className="px-4 py-1.5">
            {drafts.map((draft) => (
              <WaitingDraft
                key={draft.id}
                draft={draft}
                onOpen={() => actions.onNavigate("inbox", draft.inboxId)}
              />
            ))}
          </div>
        </SettingGroup>
      )}
      {!agent.isAltered && (
        <Rights agent={agent} groups={props.groups} onChange={actions.onChange} />
      )}
      <AgentActivity
        activity={agent.activity}
        onOpen={(entry) => {
          if (!actions.canOpenActivity(entry)) return undefined;
          const { targetSection, targetInboxId, targetChannelId } = entry;
          return () => actions.onNavigate(targetSection, targetInboxId, targetChannelId);
        }}
      />
    </>
  );
}
