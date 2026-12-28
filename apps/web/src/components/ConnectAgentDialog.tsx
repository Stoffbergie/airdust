import { Inbox, Loader, Pencil } from "lucide-react";
import { useRef, useState } from "react";

import type { AgentChange, AgentRights } from "@airdust/contracts";
import { AGENT_LEVELS, levelOf, withoutLooseRights } from "@airdust/shared/agentRights";

import { groupAccounts } from "../lib/accountGroups.ts";
import { previewChange } from "../lib/agentAccess.ts";
import {
  describeExceptions,
  describePrivate,
  filterGroups,
  offerLevels,
  startReading,
} from "../lib/agentLevels.ts";
import { type AgentRequest, ASSISTANT_CLIENTS } from "../lib/agentSetup.ts";
import type { AccountSummary } from "../lib/workspaceTypes.ts";
import { AgentAdvanced } from "./AgentAdvanced.tsx";
import { AgentAdvancedToggle } from "./AgentAdvancedToggle.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { FieldRow } from "./ui/field-row.tsx";
import { PaneDialog } from "./ui/pane-dialog.tsx";
import { SoftChoices } from "./ui/soft-choices.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

const CLIENT_CHOICES = ASSISTANT_CLIENTS.map(({ icon, label }) => ({
  id: icon,
  name: label,
  icon: icon === "other" ? undefined : <SourceBrandIcon kind={icon} size={18} />,
}));

/** What the new connection may do: a level, and behind Advanced the accounts of each. */
function RightsFields(props: {
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly rights: AgentRights;
  readonly onChange: (change: AgentChange) => void;
}) {
  const { rights, onChange } = props;
  const [isOpen, setIsOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const groups = groupAccounts(props.accounts);
  const { levels, sentence: levelSentence } = offerLevels(rights, props.accounts);
  const readCount = filterGroups(groups, ({ id }) => rights.read.includes(id)).length;
  const { sentence, names } = describePrivate(rights, groups);
  return (
    <>
      <FieldRow icon={<Pencil size={17} strokeWidth={1.85} />}>
        <SoftChoices
          label="What it may do"
          value={levelOf(rights)}
          options={levels}
          onChange={(id) => {
            const level = AGENT_LEVELS.find((one) => one === id);
            if (level !== undefined) onChange({ level });
          }}
        />
        <p className="w-full pl-[13px] text-[13.5px] leading-5 text-ink-muted">{levelSentence}</p>
      </FieldRow>
      {!isOpen && (
        <FieldRow icon={<Inbox size={17} strokeWidth={1.85} />}>
          <p className="flex min-w-0 items-baseline gap-2.5 pl-[13px] text-[14px] text-ink">
            <span className="shrink-0 font-semibold">
              {readCount === 1 ? "1 account" : `${String(readCount)} accounts`}
            </span>
            <span title={names} className="truncate text-[13.5px] text-ink-muted">
              {sentence}
            </span>
          </p>
        </FieldRow>
      )}
      <AgentAdvancedToggle
        buttonRef={toggleRef}
        place="dialog"
        isOpen={isOpen}
        note={describeExceptions(rights, groups)}
        onToggle={() => setIsOpen(!isOpen)}
      />
      {isOpen && (
        <div className="-mt-3.5">
          <AgentAdvanced
            place="dialog"
            toggleRef={toggleRef}
            rights={rights}
            groups={groups}
            onChange={onChange}
          />
        </div>
      )}
    </>
  );
}

/**
 * Asks which app to connect and what it may do. It starts with reading every account that is
 * switched on and not private.
 */
export function ConnectAgentDialog(props: {
  readonly accounts: ReadonlyArray<AccountSummary>;
  /** Goes to the step before this one, during the first setup. */
  readonly onBack?: (() => void) | undefined;
  readonly onClose: () => void;
  readonly onConnect: (request: AgentRequest) => Promise<unknown>;
}) {
  const [clientIcon, setClientIcon] = useState<string>(ASSISTANT_CLIENTS[0].icon);
  const [chosen, setChosen] = useState<AgentRights>();
  const [isBusy, setIsBusy] = useState(false);
  const accounts = props.accounts.filter(({ enabled }) => enabled);
  const chosenOrUsual = chosen ?? startReading(accounts);
  const rights = withoutLooseRights({
    ...chosenOrUsual,
    read: chosenOrUsual.read.filter((id) => accounts.some((account) => account.id === id)),
  });

  const connect = async () => {
    const client = ASSISTANT_CLIENTS.find(({ icon }) => icon === clientIcon);
    if (client === undefined || rights.read.length === 0) return;
    setIsBusy(true);
    try {
      await props.onConnect({
        clientLabel: client.connectionName,
        accountIds: rights.read,
        draftIds: rights.draft,
        sendIds: rights.write,
        sendPolicy: rights.sendPolicy,
      });
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <PaneDialog
      label="Connect an agent"
      isBusy={isBusy}
      onSubmit={() => void connect()}
      onClose={props.onBack !== undefined ? () => undefined : props.onClose}
      footer={
        <>
          {props.onBack !== undefined && (
            <ActionButton tone="ghost" size="lg" className="mr-auto" onClick={props.onBack}>
              Back
            </ActionButton>
          )}
          <ActionButton tone="ghost" size="lg" onClick={props.onClose}>
            Cancel
          </ActionButton>
          <ActionButton type="submit" size="lg" disabled={rights.read.length === 0}>
            Connect
          </ActionButton>
        </>
      }
    >
      <FieldRow icon={<Loader size={17} strokeWidth={1.85} />}>
        <SoftChoices
          label="App"
          value={clientIcon}
          options={CLIENT_CHOICES}
          onChange={setClientIcon}
        />
      </FieldRow>
      <RightsFields
        accounts={accounts}
        rights={rights}
        onChange={(change) => setChosen(previewChange(rights, change, accounts))}
      />
    </PaneDialog>
  );
}
