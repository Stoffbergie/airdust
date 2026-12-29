import type { ReactNode } from "react";

import type { AgentChange, ChatSourceId } from "@airdust/contracts";
import { describeReceivers } from "@airdust/shared/agentRights";
import { isChatSource } from "@airdust/shared/chatSources";

import { type AccountGroup, joinSideCalendars } from "../lib/accountGroups.ts";
import { canChangeAccess } from "../lib/agentAccess.ts";
import { summarizeReach } from "../lib/agentReach.ts";
import { formatPastTime } from "../lib/pastTime.ts";
import type { AgentConnection, AgentDraftDetailView, NavSection } from "../lib/workspaceTypes.ts";
import { AgentActivity } from "./AgentActivity.tsx";
import { AgentReach } from "./AgentReach.tsx";
import { AppIcon } from "./ui/account-icons.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { SoftChoices } from "./ui/soft-choices.tsx";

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
    <button
      type="button"
      onClick={props.onOpen}
      className="-mx-2.5 flex h-[42px] w-[calc(100%+20px)] cursor-pointer items-center gap-3 rounded-[9px] px-2.5 text-left text-[14.5px] leading-5 hover:bg-surface-hover"
    >
      <span className="flex w-6 shrink-0 justify-center">{icon}</span>
      <span className="flex min-w-0 flex-1 items-baseline gap-3">
        <span className="max-w-[70%] shrink-0 truncate font-semibold text-ink">
          {draft.channelName ?? person?.name ?? draft.subject}
        </span>
        <span className="truncate text-ink-muted">{text}</span>
      </span>
      <span className="shrink-0 text-[13px] text-ink-muted tabular-nums">{time}</span>
    </button>
  );
}

const RECIPIENT_CHOICES = [
  { id: "known-only", name: "People you know" },
  { id: "any", name: "Anyone" },
];

/** Who gets what an agent sends by itself. */
function SendingRules(props: {
  readonly agent: AgentConnection;
  readonly onChange: (change: AgentChange) => void;
}) {
  return (
    <PaneSection heading="When it sends">
      <div className="flex min-h-[50px] flex-wrap items-center gap-x-3 text-[14.5px] leading-5">
        <span className="min-w-[160px] flex-1">
          <span className="block font-semibold text-ink">It may answer</span>
          <span className="block text-[13px] leading-[18px] text-ink-muted">
            {props.agent.rights.sendPolicy === "any" ? "Answers go" : "Answers only go"}{" "}
            {describeReceivers(props.agent.rights)}
          </span>
        </span>
        <SoftChoices
          label="It may answer"
          value={props.agent.rights.sendPolicy}
          options={RECIPIENT_CHOICES}
          isDisabled={!canChangeAccess(props.agent)}
          onChange={(id) => props.onChange({ sendPolicy: id === "any" ? "any" : "known-only" })}
        />
      </div>
    </PaneSection>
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
  return (
    <>
      <section className="mt-8 first:mt-0">
        <h3 className="text-[20px] leading-[26px] font-[650] tracking-[-0.015em] text-ink">
          {agent.revoked ? "Has no access now" : title}
        </h3>
        <p className="mt-1 mb-2 text-[14px] leading-5 text-ink-muted">
          {agent.revoked ? "Does nothing until you restore its access." : detail}
        </p>
        <AgentReach
          rights={rights}
          groups={groups}
          isDisabled={!canChangeAccess(agent)}
          onChange={onChange}
        />
      </section>
      {rights.write.length > 0 && <SendingRules agent={agent} onChange={onChange} />}
    </>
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
    <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-7 pb-8">
      <div className="max-w-[760px]">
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
      </div>
    </div>
  );
}
