import { Loader } from "lucide-react";
import { useState } from "react";

import type { AgentChange, AgentRights } from "@airdust/contracts";
import { withoutLooseRights } from "@airdust/shared/agentRights";

import { groupAccounts, joinSideCalendars } from "../lib/accountGroups.ts";
import { previewChange } from "../lib/agentAccess.ts";
import { startReading, summarizeReach } from "../lib/agentReach.ts";
import { type AgentRequest, ASSISTANT_CLIENTS } from "../lib/agentSetup.ts";
import type { AccountSummary } from "../lib/workspaceTypes.ts";
import { AgentReach } from "./AgentReach.tsx";
import { SendingRules } from "./SendingRules.tsx";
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
        sendPolicy: rights.sendPolicy,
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
      <FieldRow icon={<Loader size={17} strokeWidth={1.85} />}>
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
        {rights.write.length > 0 && <SendingRules rights={rights} onChange={change} />}
      </section>
    </PaneDialog>
  );
}
