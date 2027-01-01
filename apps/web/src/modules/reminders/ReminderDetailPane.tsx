import { splitWebLinks } from "@airdust/shared/links/webLinks";

import type { ReminderSummaryView } from "../../workspace/workspaceTypes.ts";
import { ExternalLink } from "../links/ExternalLink.tsx";
import { formatDue, type ShownClock } from "./reminderLabels.ts";
import { ReminderOrigin } from "./ReminderOrigin.tsx";
import { ReminderReply } from "./ReminderReply.tsx";
import { ReminderSteps } from "./ReminderSteps.tsx";
import type { ReminderTools } from "./reminderTools.ts";
import { useReadyReply } from "./useReadyReply.ts";
import { useReminderOrigin } from "./useReminderOrigin.ts";

interface ReminderDetailPaneProps {
  readonly reminder: ReminderSummaryView;
  /** The name of its list, when there is more than one. */
  readonly listName: string | undefined;
  readonly tools: ReminderTools;
  /** Whether it was ticked here and is still open since. */
  readonly isJustDone: boolean;
}

function ReminderFacts(props: {
  readonly reminder: ReminderSummaryView;
  readonly listName: string | undefined;
  readonly clock: ShownClock;
}) {
  const { completed, dueAt, isAllDay, sectionName, tags } = props.reminder;
  const places = [props.listName, sectionName].filter((name) => name !== undefined);
  if (dueAt === undefined && places.length === 0 && tags.length === 0) return null;
  return (
    <p className="flex flex-wrap gap-x-4 gap-y-0.5 text-[14.5px] leading-[22px] [overflow-wrap:anywhere] text-ink-muted">
      {dueAt !== undefined && (
        <b className="font-semibold text-ink tabular-nums">
          {formatDue({ dueAt, isAllDay, completed }, props.clock)}
        </b>
      )}
      {places.length > 0 && <span>{places.join(", ")}</span>}
      {tags.length > 0 && <span>{tags.map((tag) => `#${tag}`).join(" ")}</span>}
    </p>
  );
}

function ReminderNotes({ notes }: { readonly notes: string }) {
  return (
    <p className="mt-3 max-w-[68ch] text-[15px] leading-6 [overflow-wrap:anywhere] whitespace-pre-wrap text-ink">
      {splitWebLinks(notes).map(({ text, start, href }) =>
        href === undefined ? (
          text
        ) : (
          <ExternalLink key={start} href={href}>
            {text}
          </ExternalLink>
        ),
      )}
    </p>
  );
}

/** What there is to know about the open reminder: when, where, its steps and where it came from. */
export function ReminderDetailPane(props: ReminderDetailPaneProps) {
  const { reminder, tools } = props;
  const { clock } = tools;
  const origin = useReminderOrigin(reminder.id, tools.revision);
  const reply = useReadyReply(reminder, origin, props.isJustDone);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-[26px] pb-5">
        <ReminderFacts reminder={reminder} listName={props.listName} clock={clock} />
        {reminder.notes.length > 0 && <ReminderNotes notes={reminder.notes} />}
        <ReminderSteps reminder={reminder} actions={tools} />
        {origin !== undefined && (
          <ReminderOrigin origin={origin} clock={clock} onOpen={() => tools.onOpenOrigin(origin)} />
        )}
      </div>
      {origin !== undefined && reply.isShown && (
        <div className="max-h-full min-h-0 shrink overflow-y-auto">
          <ReminderReply
            origin={origin}
            draftKey={reply.draftKey}
            revision={tools.revision}
            actions={tools.replies}
            onSent={reply.onSent}
          />
        </div>
      )}
    </div>
  );
}
