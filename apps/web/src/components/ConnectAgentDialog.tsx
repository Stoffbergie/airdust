import { Loader, Pencil } from "lucide-react";
import { useState } from "react";

import { type AccountGroup, groupAccounts, nameApp } from "../lib/accountGroups.ts";
import { type AgentRequest, ASSISTANT_CLIENTS } from "../lib/agentSetup.ts";
import type { AccountSummary } from "../lib/workspaceTypes.ts";
import { AccountGroupIcon, AppIcon } from "./ui/account-icons.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { FieldRow } from "./ui/field-row.tsx";
import { PaneDialog } from "./ui/pane-dialog.tsx";
import { SoftChoice } from "./ui/soft-choice.tsx";
import { SoftChoices } from "./ui/soft-choices.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

const CLIENT_CHOICES = ASSISTANT_CLIENTS.map(({ icon, label }) => ({
  id: icon,
  name: label,
  icon: icon === "other" ? undefined : <SourceBrandIcon kind={icon} size={18} />,
}));

const DRAFTING_CHOICES = [
  { id: "read", name: "Only reads" },
  { id: "draft", name: "Writes drafts too" },
];

/** An account with a switch for all of it, and its apps to choose one by one. */
function AccountChoice(props: {
  readonly group: AccountGroup;
  readonly chosenIds: ReadonlySet<string>;
  readonly onChange: (accountIds: ReadonlyArray<string>, isChosen: boolean) => void;
}) {
  const { group, chosenIds, onChange } = props;
  return (
    <FieldRow icon={<AccountGroupIcon group={group} />}>
      <div className="flex h-9 w-full min-w-0 items-center gap-2.5 pl-[13px] text-[14px]">
        <span className="truncate font-semibold text-ink">{group.name}</span>
        <span className="min-w-0 flex-1 shrink-[2] truncate text-[13.5px] text-ink-muted">
          {group.address}
        </span>
        <ToggleSwitch
          size="sm"
          label={`Read ${group.name}`}
          checked={group.accounts.some(({ id }) => chosenIds.has(id))}
          onChange={(isOn) =>
            onChange(
              group.accounts.map(({ id }) => id),
              isOn,
            )
          }
        />
      </div>
      {group.accounts.map((account) => {
        const isOn = chosenIds.has(account.id);
        const baseApp = nameApp(account);
        const hasSameApp = group.accounts.some(
          (other) => other.id !== account.id && other.source === account.source,
        );
        const label = hasSameApp ? `${baseApp}: ${account.displayName}` : baseApp;
        const ariaLabel = account.isPersonal
          ? `${label} of ${group.name}, private`
          : `${label} of ${group.name}`;
        return (
          <SoftChoice
            key={account.id}
            isOn={isOn}
            aria-label={ariaLabel}
            title={account.isPersonal ? "Private" : undefined}
            onClick={() => onChange([account.id], !isOn)}
          >
            <span className={isOn ? "" : "opacity-[.38] grayscale"}>
              <AppIcon source={account.source} size={18} />
            </span>
            {label}
          </SoftChoice>
        );
      })}
    </FieldRow>
  );
}

function resolveSelection(
  groups: ReadonlyArray<AccountGroup>,
  chosenIds: ReadonlySet<string>,
): { readonly activeChosenIds: ReadonlySet<string>; readonly hasMail: boolean } {
  const availableIds = new Set<string>(
    groups.flatMap(({ accounts }) => accounts.map(({ id }) => id)),
  );
  const activeChosenIds = new Set([...chosenIds].filter((id) => availableIds.has(id)));
  const hasMail = groups.some(({ accounts }) =>
    accounts.some(({ id, source }) => source === "mail" && activeChosenIds.has(id)),
  );
  return { activeChosenIds, hasMail };
}

/** Asks which app to connect, what it may read and whether it writes drafts. Nothing is on yet. */
export function ConnectAgentDialog(props: {
  readonly accounts: ReadonlyArray<AccountSummary>;
  /** Goes to the step before this one, during the first setup. */
  readonly onBack?: (() => void) | undefined;
  readonly onClose: () => void;
  readonly onConnect: (request: AgentRequest) => Promise<unknown>;
}) {
  const [clientIcon, setClientIcon] = useState<string>(ASSISTANT_CLIENTS[0].icon);
  const [chosenIds, setChosenIds] = useState<ReadonlySet<string>>(new Set<string>());
  const [canDraft, setCanDraft] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const groups = groupAccounts(props.accounts.filter(({ enabled }) => enabled));
  const { activeChosenIds, hasMail } = resolveSelection(groups, chosenIds);
  const needsMailForDrafts = canDraft && activeChosenIds.size > 0 && !hasMail;

  const changeAccounts = (accountIds: ReadonlyArray<string>, isChosen: boolean) =>
    setChosenIds((before) => {
      const changed = new Set(accountIds);
      return isChosen ? before.union(changed) : before.difference(changed);
    });

  const connect = async () => {
    const client = ASSISTANT_CLIENTS.find(({ icon }) => icon === clientIcon);
    if (client === undefined || activeChosenIds.size === 0 || needsMailForDrafts) return;
    setIsBusy(true);
    try {
      await props.onConnect({
        clientLabel: client.connectionName,
        accountIds: [...activeChosenIds],
        draftIds: canDraft ? [...activeChosenIds] : [],
        sendIds: [],
        sendPolicy: "known-only",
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
          <ActionButton
            type="submit"
            size="lg"
            disabled={activeChosenIds.size === 0 || needsMailForDrafts}
          >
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
      {groups.map((group) => (
        <AccountChoice
          key={group.key}
          group={group}
          chosenIds={activeChosenIds}
          onChange={changeAccounts}
        />
      ))}
      {groups.length === 0 && (
        <p className="pl-[47px] text-[14px] text-ink-muted">No accounts are set up yet</p>
      )}
      <FieldRow icon={<Pencil size={17} strokeWidth={1.85} />}>
        <SoftChoices
          label="Drafts"
          value={canDraft ? "draft" : "read"}
          options={DRAFTING_CHOICES}
          onChange={(id) => setCanDraft(id === "draft")}
        />
        {needsMailForDrafts && (
          <p className="w-full pl-[13px] text-[13px] text-ink-muted">
            Drafts only work with a mail account
          </p>
        )}
      </FieldRow>
    </PaneDialog>
  );
}
