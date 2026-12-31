import { HoverCard, HoverCardContent, HoverCardTrigger } from "@ui-sdk/react/hover-card";
import { useState } from "react";

import type { ChatReactorsView } from "@airdust/contracts";

import { useReactors } from "../lib/useReactors.ts";
import type { ChatEntry } from "../lib/workspaceTypes.ts";
import { PeopleWithTimes } from "./PeopleWithTimes.tsx";
import { ReactionEmoji } from "./ReactionEmoji.tsx";

type Reaction = ChatEntry["reactions"][number];
type ToggleReaction = ((emoji: string) => void) | undefined;

/** Who gave a reaction, and when where the chat app tells that. */
function ReactorsCard(props: { readonly emoji: string; readonly reactors: ChatReactorsView }) {
  const { people, unnamed } = props.reactors;
  const others = people.length > 0 ? `and ${String(unnamed)} more` : `${String(unnamed)} reacted`;
  return (
    <HoverCardContent
      side="top"
      align="start"
      sideOffset={8}
      collisionPadding={12}
      className="airdust-popover-enter airdust-raised z-40 max-h-[360px] w-[270px] overflow-y-auto rounded-[14px] px-4 py-3.5 outline-none"
    >
      <PeopleWithTimes
        title={
          <span className="flex items-center gap-1.5">
            Reacted with <ReactionEmoji emoji={props.emoji} />
          </span>
        }
        people={people.map(({ reactedAt, ...person }) => ({ ...person, at: reactedAt }))}
      />
      {unnamed > 0 && <p className="text-[13px] leading-6 text-ink-muted">{others}</p>}
    </HoverCardContent>
  );
}

/** Plays when a click changes the reaction, and never for what comes in from others. */
function describeMotion(wasOwn: boolean | undefined, isOwn: boolean) {
  if (wasOwn === undefined || wasOwn === isOwn) return { emoji: "", count: "" };
  return isOwn
    ? { emoji: "airdust-reaction-add", count: "airdust-count-up" }
    : { emoji: "airdust-reaction-remove", count: "airdust-count-down" };
}

function ReactionPill(props: {
  readonly itemId: string;
  readonly reaction: Reaction;
  readonly onToggle: ToggleReaction;
}) {
  const { itemId, reaction, onToggle } = props;
  const { emoji, count, meReacted } = reaction;
  const [isPointedAt, setIsPointedAt] = useState(false);
  const [wasOwn, setWasOwn] = useState<boolean>();
  const [isRolling, setIsRolling] = useState(false);
  const reactors = useReactors(itemId, reaction, isPointedAt);
  const motion = describeMotion(wasOwn, meReacted);
  return (
    <HoverCard delay={220} closeDelay={120}>
      <HoverCardTrigger
        render={
          <button
            type="button"
            disabled={onToggle === undefined}
            aria-pressed={meReacted}
            onPointerEnter={() => setIsPointedAt(true)}
            onPointerLeave={() => setIsPointedAt(false)}
            onFocus={() => setIsPointedAt(true)}
            onBlur={() => setIsPointedAt(false)}
            onClick={() => {
              setWasOwn(meReacted);
              setIsRolling(true);
              onToggle?.(emoji);
            }}
            className={`airdust-press inline-flex h-6 items-center gap-[5px] rounded-full pr-[9px] pl-1.5 text-[12px] font-semibold text-ink enabled:cursor-pointer ${
              meReacted ? "bg-soft-strong" : "bg-ink/4 enabled:hover:bg-ink/8"
            }`}
          >
            <span key={String(meReacted)} className={`inline-flex ${motion.emoji}`}>
              <ReactionEmoji emoji={emoji} isUntitled />
            </span>
            <span
              key={count}
              onAnimationEnd={() => setIsRolling(false)}
              className={`inline-block tabular-nums ${isRolling ? motion.count : ""}`}
            >
              {count}
            </span>
          </button>
        }
      />
      {reactors !== undefined && <ReactorsCard emoji={emoji} reactors={reactors} />}
    </HoverCard>
  );
}

/** Reactions under a message. Your own stand on a darker fill; pressing one adds or removes yours. */
export function ChatReactionsBar(props: {
  readonly itemId: string;
  readonly reactions: ChatEntry["reactions"];
  /** Absent where a message can only be read. */
  readonly onToggleReaction: ToggleReaction;
}) {
  const { itemId, reactions, onToggleReaction } = props;
  if (reactions.length === 0) return null;
  return (
    <div className="mt-1 -ml-1 flex flex-wrap items-center gap-1">
      {reactions.map((reaction) => (
        <ReactionPill
          key={reaction.key ?? reaction.emoji}
          itemId={itemId}
          reaction={reaction}
          onToggle={onToggleReaction}
        />
      ))}
    </div>
  );
}
