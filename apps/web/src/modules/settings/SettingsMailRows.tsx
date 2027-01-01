import { useRef, useState } from "react";

import { AccountIconPicker } from "../../ui/controls/account-icon-picker.tsx";
import { ToggleSwitch } from "../../ui/controls/toggle-switch.tsx";
import { SettingGroup, SettingRow } from "../../ui/setting-row.tsx";
import type { useAirdustWorkspace } from "../../workspace/useAirdustWorkspace.ts";
import type { AccountSummary } from "../../workspace/workspaceTypes.ts";
import { MissingAccessRow } from "../accounts/MissingAccessRow.tsx";
import { ShowAppInDockRow } from "../accounts/ShowAppInDockRow.tsx";
import { usePermissionChecks } from "../accounts/usePermissionChecks.ts";
import { useOptimisticToggle } from "./useOptimisticToggle.ts";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

/** The name of an account as something you type. Enter or leaving saves it, Escape puts it back. */
function AccountNameField(props: {
  readonly account: AccountSummary;
  readonly onRename: (name: string) => Promise<boolean>;
}) {
  const { address, label } = props.account;
  const name = label === address ? "" : label;
  const [typed, setTyped] = useState<string>();
  const pendingRef = useRef<string | undefined>(undefined);
  const saveSeqRef = useRef(0);
  const save = () => {
    if (typed === undefined) return;
    const next = typed.trim();
    const baseline = pendingRef.current ?? name;
    if (next === baseline) {
      if (pendingRef.current === undefined) setTyped(undefined);
      return;
    }
    const seq = ++saveSeqRef.current;
    pendingRef.current = next;
    const saving = typed;
    void props.onRename(next === "" ? address : next).then((ok) => {
      if (saveSeqRef.current !== seq) return;
      pendingRef.current = undefined;
      if (ok) setTyped((current) => (current === saving ? undefined : current));
    });
  };
  return (
    <input
      type="text"
      aria-label={`Name for ${address}`}
      placeholder="Name"
      value={typed ?? name}
      onChange={(event) => setTyped(event.target.value)}
      onBlur={save}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") save();
        if (event.key !== "Escape" || typed === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        setTyped(undefined);
      }}
      className="h-[34px] w-32 max-w-full min-w-[88px] rounded-[10px] border-0 bg-soft px-3 text-[14.5px] font-semibold text-ellipsis text-ink outline-none placeholder:font-medium placeholder:text-ink-secondary focus:bg-soft-strong"
    />
  );
}

function MailAccountRow({
  ws,
  account,
}: {
  readonly ws: Workspace;
  readonly account: AccountSummary;
}) {
  const accountId = account.id;
  const { checked, toggle } = useOptimisticToggle({
    key: accountId,
    value: account.enabled,
    revision: ws.revision,
    onToggle: (enabled) => ws.updateAccount({ accountId, enabled }),
  });
  return (
    <div className="flex min-h-[49px] flex-wrap items-center gap-3 border-b border-hairline px-4 py-2 last:border-b-0">
      <AccountIconPicker
        value={account.icon ?? "mail"}
        provider={account.mailProvider}
        accountAddress={account.address}
        onChange={(icon) => void ws.updateAccount({ accountId, icon })}
      />
      <AccountNameField
        account={account}
        onRename={(label) => ws.updateAccount({ accountId, label })}
      />
      <span className="min-w-0 flex-[1_1_80px] truncate text-[13.5px] text-ink-muted">
        {account.address}
      </span>
      <ToggleSwitch checked={checked} onChange={toggle} label={`Show ${account.address}`} />
    </div>
  );
}

/** The accounts of Apple Mail with their names, and whether its app shows in the Dock. */
export function SettingsMailRows({ ws }: { readonly ws: Workspace }) {
  const { canReadFiles } = usePermissionChecks(ws, { scope: "none" });
  const accounts = ws.accounts.filter((account) => account.source === "mail");
  const appState = ws.snapshot?.appleMail;
  const isReading = accounts.length === 0 && ws.snapshot?.firstSyncPending === true;
  return (
    <>
      <SettingGroup heading="Accounts">
        <MissingAccessRow ws={ws} needs="files" />
        {accounts.map((account) => (
          <MailAccountRow key={account.id} ws={ws} account={account} />
        ))}
        {accounts.length === 0 && canReadFiles && (
          <SettingRow name={isReading ? "Reading Apple Mail" : "No accounts in Apple Mail yet"} />
        )}
      </SettingGroup>
      {appState !== undefined && (
        <ShowAppInDockRow
          appName="Apple Mail"
          state={appState}
          revision={ws.revision}
          hiddenDetail="When off, it fetches your mail out of sight"
          closedDetail="New mail comes in once Apple Mail runs again"
          onToggle={ws.showAppleMail}
        />
      )}
    </>
  );
}
