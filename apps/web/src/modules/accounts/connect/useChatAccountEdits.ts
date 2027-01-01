import { useState } from "react";

import type { ChatSourceId } from "@airdust/contracts";

import type { AccountSummary } from "../../../workspace/workspaceTypes.ts";

/** Keeps which tenants or workspaces are switched on until the panel is saved. */
export function useChatAccountEdits(
  source: ChatSourceId,
  accounts: ReadonlyArray<AccountSummary>,
  onUpdateAccount: (patch: { readonly accountId: string; readonly enabled: boolean }) => void,
) {
  const [edits, setEdits] = useState<Readonly<Record<string, boolean>>>({});
  const known = accounts.filter((account) => account.source === source);
  const connected = known.filter((account) => !account.id.endsWith(":detected"));
  const isOn = (account: AccountSummary) => edits[account.id] ?? account.enabled;
  return {
    isFound: known.length > 0,
    accounts: connected,
    isOn,
    onChange: (accountId: string, next: boolean) => setEdits({ ...edits, [accountId]: next }),
    saveAccounts: () => {
      for (const account of connected) {
        if (isOn(account) === account.enabled) continue;
        onUpdateAccount({ accountId: account.id, enabled: isOn(account) });
      }
    },
  };
}
