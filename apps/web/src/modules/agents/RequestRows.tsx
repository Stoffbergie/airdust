import { formatPastTime } from "../../ui/behaviour/pastTime.ts";
import { AgentMark } from "../../ui/icons/agent-mark.tsx";
import { AgentTile } from "../../ui/icons/agent-tile.tsx";
import { Icon } from "../../ui/icons/icon.tsx";
import type { AccountGroup } from "../accounts/accountGroups.ts";
import type { InboxLines } from "../settings/look.ts";
import { describeAsked, type RequestGroup, type WaitingRequest } from "./accessRequests.ts";

const NAMES = new Intl.ListFormat("en-GB");

function RequestMark(props: { readonly waiting: WaitingRequest; readonly size: number }) {
  const { waiting, size } = props;
  const { request, agent } = waiting;
  if (agent !== undefined) return <AgentMark agent={agent} size={size} />;
  if (request.icon !== undefined) return <AgentTile icon={request.icon} size={size} />;
  return <Icon name="plug" size={size > 20 ? "large" : "medium"} />;
}

function RequestRow(props: {
  readonly group: RequestGroup;
  readonly asked: string;
  readonly lines: InboxLines;
  readonly isOpen: boolean;
  readonly onOpen: () => void;
}) {
  const { group, asked } = props;
  const [first] = group;
  const name = NAMES.format(group.map(({ request }) => request.name));
  const time = (
    <span className="shrink-0 text-[11.5px] text-ink-muted tabular-nums">
      {formatPastTime(first.request.askedAt)}
    </span>
  );
  const look = props.isOpen ? "bg-surface-selected" : "hover:bg-surface-hover";
  if (props.lines === "one") {
    return (
      <button
        type="button"
        aria-current={props.isOpen}
        onClick={props.onOpen}
        className={`flex h-[30px] w-full cursor-pointer items-center gap-2 rounded-[7px] px-2 text-left text-[13px] leading-[18px] -outline-offset-2 ${look}`}
      >
        <span className="flex w-5 shrink-0 justify-center">
          <RequestMark waiting={first} size={20} />
        </span>
        <span className="max-w-[136px] shrink-0 truncate font-bold text-ink">{name}</span>
        <span className="min-w-0 flex-1 truncate text-overlap">{asked}</span>
        {time}
      </button>
    );
  }
  return (
    <button
      type="button"
      aria-current={props.isOpen}
      onClick={props.onOpen}
      className={`flex h-[52px] w-full cursor-pointer items-center gap-2.5 rounded-[8px] px-2.5 text-left -outline-offset-2 ${look}`}
    >
      <span className="flex w-7 shrink-0 justify-center">
        <RequestMark waiting={first} size={28} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2">
          <span className="truncate text-[13.5px] leading-[18px] font-semibold text-ink">
            {name}
          </span>
          {time}
        </span>
        <span className="mt-0.5 block truncate text-[12.5px] leading-[17px] text-overlap">
          {asked}
        </span>
      </span>
    </button>
  );
}

/** What agents ask for, above everything that came in, until it is answered. */
export function RequestRows(props: {
  readonly requests: ReadonlyArray<RequestGroup>;
  readonly groups: ReadonlyArray<AccountGroup>;
  readonly lines: InboxLines;
  readonly openGroupId: string | undefined;
  readonly onOpen: (requestId: string) => void;
}) {
  const { requests, lines } = props;
  if (requests.length === 0) return null;
  return (
    <section
      aria-label="Agents that ask for access"
      className="max-h-[40%] shrink-0 overflow-y-auto px-2 pt-2"
    >
      <h2
        className={`text-[11.5px] leading-[17px] font-medium text-ink-muted ${lines === "one" ? "px-2 py-1" : "px-2.5 pb-1"}`}
      >
        New
      </h2>
      {requests.map((group) => (
        <RequestRow
          key={group[0].request.groupId}
          group={group}
          asked={describeAsked(group, props.groups)}
          lines={lines}
          isOpen={group[0].request.groupId === props.openGroupId}
          onOpen={() => props.onOpen(group[0].request.id)}
        />
      ))}
    </section>
  );
}
