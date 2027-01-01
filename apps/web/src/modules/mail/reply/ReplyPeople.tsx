import { type KeyboardEvent, useEffect, useRef, useState } from "react";

import type { MailReplyTargets } from "@airdust/contracts";
import { nameMailbox } from "@airdust/shared/mail/automaticMail";
import { labelRecipients } from "@airdust/shared/mail/mailRecipients";

import type { ContactSuggestionView } from "../../../workspace/workspaceTypes.ts";
import type { MailPeople, SavedReply } from "../../writing/drafts/savedDrafts.ts";
import { RecipientField } from "../../writing/recipients/RecipientField.tsx";
import { findNamesakes } from "../../writing/recipients/recipientInput.ts";
import { listPeople, resolveReplyPeople, shortNames, toChosenReply } from "./replyPeople.ts";
import { ReplyRecipientMenu } from "./ReplyRecipientMenu.tsx";

const LINE = "min-h-[33px] border-b border-hairline";

interface ReplyPeopleProps {
  readonly targets: MailReplyTargets;
  readonly reply: Pick<SavedReply, "replyMode" | "people">;
  /** The address the reply goes out from, which is always the one its thread arrived at. */
  readonly lockedAccount: string | undefined;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly isSending: boolean;
  /** True when the answered message is still the newest in the thread. */
  readonly canFollowNewest: boolean;
  /** Called when the lines open, from when on newer mail must not change who is on them. */
  readonly onOpenLines: () => void;
  readonly onChange: (reply: Partial<SavedReply>) => void;
  /** Goes on with the text. */
  readonly onLeave: () => void;
  readonly onSend: () => boolean;
}

function PeopleLines(
  props: ReplyPeopleProps & {
    readonly people: MailPeople;
    /** Whether the cursor goes to the first line. */
    readonly startsHere: boolean;
    readonly onClose: () => void;
  },
) {
  const { people, contacts, startsHere } = props;
  const toRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (startsHere) toRef.current?.focus();
  }, [startsHere]);
  const namesakes = findNamesakes([people.to, people.cc, people.bcc], contacts);
  const change = (patch: Partial<MailPeople>) =>
    props.onChange(toChosenReply(props.targets, { ...people, ...patch }));
  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.stopPropagation();
      props.onClose();
    } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.repeat) {
      event.preventDefault();
      const field = event.target instanceof HTMLElement ? event.target : undefined;
      field?.blur();
      if (!props.onSend()) field?.focus();
    }
  };
  return (
    <div className="px-4 pt-1" onKeyDown={handleKeyDown}>
      <RecipientField
        label="To"
        value={people.to}
        contacts={contacts}
        namesakes={namesakes}
        inputRef={toRef}
        onChange={(to) => change({ to })}
        className={LINE}
      >
        {props.lockedAccount !== undefined && (
          <span className="flex h-8 max-w-[40%] shrink-0 items-center text-ink-muted">
            <span className="truncate">from {props.lockedAccount}</span>
          </span>
        )}
      </RecipientField>
      <div className="flex flex-col @md:flex-row @md:gap-4">
        <RecipientField
          label="Cc"
          value={people.cc}
          contacts={contacts}
          namesakes={namesakes}
          onChange={(cc) => change({ cc })}
          className={`flex-1 ${LINE}`}
        />
        <RecipientField
          label="Bcc"
          value={people.bcc}
          contacts={contacts}
          namesakes={namesakes}
          onChange={(bcc) => change({ bcc })}
          className={`flex-1 ${LINE}`}
        />
      </div>
      <label className={`flex items-center text-[13px] ${LINE}`}>
        <span className="w-[58px] shrink-0 text-ink-muted">Subject</span>
        <input
          type="text"
          value={people.subject}
          onChange={(event) => change({ subject: event.target.value })}
          className="min-w-0 flex-1 border-0 bg-transparent text-[14px] text-ink outline-none focus-visible:outline-none"
        />
      </label>
    </div>
  );
}

function describePeople(props: ReplyPeopleProps, people: MailPeople) {
  const { targets, reply } = props;
  const everyone = listPeople(people.to, people.cc, people.bcc);
  const names = shortNames(everyone);
  const count = String(everyone.length);
  const [only] = everyone;
  if (reply.replyMode === "all" && everyone.length > 1) {
    return { label: `Everyone · ${count}`, names: names.join(", ") };
  }
  if (reply.replyMode === "chosen") {
    const subject = people.subject === targets.subject ? [] : [`“${people.subject}”`];
    const label = everyone.length === 1 ? "1 person" : `${count} people`;
    return { label, names: [names.join(", "), ...subject].filter(Boolean).join(" · ") };
  }
  const shown =
    only !== undefined && everyone.length === 1
      ? nameMailbox(only.name, only.address)
      : names.join(", ");
  return { label: `Just ${names.join(", ")}`, names: shown };
}

function chooseRecipientGroup(
  props: ReplyPeopleProps,
  people: MailPeople,
  replyMode: "all" | "single",
): Partial<SavedReply> {
  const chosen = toChosenReply(props.targets, {
    ...resolveReplyPeople(props.targets, { replyMode }),
    subject: people.subject,
  });
  const untie = chosen.replyMode === "all" && chosen.people === undefined && props.canFollowNewest;
  return untie ? { ...chosen, answeredItemId: undefined } : chosen;
}

function PeopleLine(
  props: ReplyPeopleProps & { readonly people: MailPeople; readonly onOpen: () => void },
) {
  const { targets, reply, people } = props;
  const { label, names } = describePeople(props, people);
  const hasChoice =
    targets.replyAllCc.length > 0 ||
    targets.replyAllTo !== targets.reply ||
    reply.replyMode === "chosen";
  return (
    <div className="flex items-center gap-2 pt-2.5 pr-3.5 pl-2.5 text-[13px]">
      {hasChoice && (
        <ReplyRecipientMenu
          label={label}
          targets={targets}
          replyMode={reply.replyMode}
          contacts={props.contacts}
          onChange={(replyMode) => props.onChange(chooseRecipientGroup(props, people, replyMode))}
        />
      )}
      <button
        type="button"
        onClick={props.onOpen}
        title={labelRecipients(people)}
        className={`min-w-0 cursor-pointer truncate rounded-[6px] text-ink-muted hover:text-ink ${hasChoice ? "" : "pl-1.5"}`}
      >
        {names}
      </button>
      {targets.isSenderOnly === true && (
        <span className="shrink-0 text-ink-muted">Not downloaded, others unknown</span>
      )}
      <button
        type="button"
        onClick={props.onOpen}
        className="ml-auto h-7 shrink-0 cursor-pointer rounded-full px-2 text-ink-secondary hover:bg-ink/6 hover:text-ink"
      >
        Cc, Bcc
      </button>
    </div>
  );
}

/**
 * Who gets a mail reply: one line to choose from, or To, Cc, Bcc and Subject to change. The lines
 * show when people were chosen one by one, also when their mail was refused or cancelled, and stay
 * until they are folded away.
 */
export function ReplyPeople(props: ReplyPeopleProps) {
  const hasChosen = props.reply.people !== undefined && !props.isSending;
  const [hadChosen, setHadChosen] = useState(hasChosen);
  const [lines, setLines] = useState<"folded" | "shown" | "opened">(hasChosen ? "shown" : "folded");
  if (hasChosen !== hadChosen) {
    setHadChosen(hasChosen);
    if (hasChosen && lines === "folded") setLines("shown");
  }
  const people = resolveReplyPeople(props.targets, props.reply);
  if (lines === "folded") {
    const open = () => {
      props.onOpenLines();
      setLines("opened");
    };
    return <PeopleLine {...props} people={people} onOpen={open} />;
  }
  const close = () => {
    setLines("folded");
    props.onLeave();
  };
  return <PeopleLines {...props} people={people} startsHere={lines === "opened"} onClose={close} />;
}
