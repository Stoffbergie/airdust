import { useState } from "react";

import type { AgentChange, AgentRights } from "@airdust/contracts";
import { withoutLooseRights } from "@airdust/shared/agents/agentRights";

import { ActionButton } from "../../ui/controls/action-button.tsx";
import { SoftChoices } from "../../ui/controls/soft-choices.tsx";
import { FieldRow } from "../../ui/field-row.tsx";
import { Icon } from "../../ui/icons/icon.tsx";
import { SourceBrandIcon } from "../../ui/icons/source-brand-icon.tsx";
import { PaneDialog } from "../../ui/popups/pane-dialog.tsx";
import type { AccountSummary } from "../../workspace/workspaceTypes.ts";
import { groupAccounts, joinSideCalendars } from "../accounts/accountGroups.ts";
import { previewChange } from "./agentAccess.ts";
import { startReading, summarizeReach } from "./agentReach.ts";
import { AgentReach } from "./AgentReach.tsx";
import { type AgentRequest, ASSISTANT_CLIENTS } from "./agentSetup.ts";

const CLIENT_CHOICES = ASSISTANT_CLIENTS.map(({ icon, label }) => ({
  id: icon,
  name: label,
  icon: icon === "other" ? undefined : <SourceBrandIcon kind={icon} size={18} />,
}));

/**
 * Asks which app to connect and what it may do. It starts with reading every account that is
 * switched on and not private.
 */
export function ConnectAgentDialog(props: {
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly onBack: () => void;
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

  const groups = joinSideCalendars(groupAccounts(accounts));
  const { title, detail } = summarizeReach(rights, groups);
  const change = (next: AgentChange) => setChosen(previewChange(rights, next, accounts));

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
      });
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <PaneDialog
      label="Set up by hand"
      isBusy={isBusy}
      onSubmit={() => void connect()}
      onClose={props.onBack}
      footer={
        <>
          <ActionButton tone="ghost" size="lg" className="mr-auto" onClick={props.onBack}>
            Back
          </ActionButton>
          <ActionButton tone="ghost" size="lg" onClick={props.onClose}>
            Cancel
          </ActionButton>
          <ActionButton type="submit" size="lg" disabled={rights.read.length === 0}>
            Connect
          </ActionButton>
        </>
      }
    >
      <FieldRow icon={<Icon name="agent" />}>
        <SoftChoices
          label="App"
          value={clientIcon}
          options={CLIENT_CHOICES}
          onChange={setClientIcon}
        />
      </FieldRow>
      <section aria-label="What it can reach">
        <h3 className="text-[16px] leading-[23px] font-semibold tracking-[-0.01em] text-ink">
          {title}
        </h3>
        <p className="mb-1 text-[13.5px] leading-5 text-ink-muted">{detail}</p>
        <AgentReach rights={rights} groups={groups} isDisabled={false} onChange={change} />
      </section>
    </PaneDialog>
  );
}
