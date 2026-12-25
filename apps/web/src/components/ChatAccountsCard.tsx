import { useState } from "react";

import type { AccountSummary, ChatChannel } from "../lib/workspaceTypes.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

function plural(count: number, noun: string): string {
  return `${count.toLocaleString()} ${count === 1 ? noun : `${noun}s`}`;
}

function describeFirstRead(messageCount: number): string {
  if (messageCount === 0) return "Getting conversations…";
  return `Getting conversations… ${plural(messageCount, "message")} so far`;
}

function describeAccount(
  account: AccountSummary,
  options: { readonly appName: string; readonly channelCount: number; readonly isOn: boolean },
): string {
  if (!options.isOn) return "Off";
  switch (account.freshness) {
    case "reconnect_required":
      return `The sign-in has expired. Open ${options.appName} and sign in.`;
    case "permission_required":
      return "The sign-in could not be read. Connect again and allow access.";
    case "degraded":
      return `${options.appName} refuses to show its conversations.`;
    case "stale":
      return "Cannot be read right now. Airdust keeps trying.";
    case "unavailable":
      return describeFirstRead(account.messagesSoFar ?? 0);
    case "live":
      return plural(options.channelCount, "channel");
  }
}

function describeSignIn(
  appName: string,
  { isFound, isConnecting }: { readonly isFound: boolean; readonly isConnecting: boolean },
): string {
  if (!isFound) return `Sign in to ${appName} on this Mac to connect it here.`;
  return isConnecting
    ? "If macOS shows a window, choose Always Allow there. Airdust waits for your answer."
    : `macOS may ask for access to the ${appName} sign-in. It is never saved to disk.`;
}

function connectLabel(isConnecting: boolean, hasAccounts: boolean): string {
  if (isConnecting) return "Connecting…";
  return hasAccounts ? "Refresh" : "Connect";
}

/** Lists every signed-in Teams tenant or Slack workspace, and connects the app on this Mac. */
export function ChatAccountsCard(props: {
  readonly appName: string;
  readonly isFound: boolean;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly isOn: (account: AccountSummary) => boolean;
  readonly onChange: (accountId: string, isOn: boolean) => void;
  readonly onConnect: () => Promise<boolean>;
}) {
  const { appName, accounts } = props;
  const [isConnecting, setIsConnecting] = useState(false);
  const connect = () => {
    setIsConnecting(true);
    void props.onConnect().finally(() => setIsConnecting(false));
  };
  return (
    <div className="mb-3.5 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
      <div className="flex items-center justify-between gap-3 px-4 py-2.5">
        <div className="min-w-0 text-[12.5px] text-ink-muted">
          {describeSignIn(appName, { isFound: props.isFound, isConnecting })}
        </div>
        {props.isFound && (
          <ActionButton
            tone={accounts.length > 0 ? "secondary" : "primary"}
            size="sm"
            disabled={isConnecting}
            onClick={connect}
          >
            {connectLabel(isConnecting, accounts.length > 0)}
          </ActionButton>
        )}
      </div>
      {accounts.map((account) => {
        const channelCount = props.channels.filter((ch) => ch.accountId === account.id).length;
        const isOn = props.isOn(account);
        const isNameShared = accounts.some(
          (other) => other.id !== account.id && other.label === account.label,
        );
        const status = describeAccount(account, { appName, channelCount, isOn });
        return (
          <div
            key={account.id}
            className="flex items-center justify-between gap-3 border-t border-hairline px-4 py-2.5"
          >
            <div className="min-w-0">
              <div className="truncate text-[13px] font-medium text-ink">{account.label}</div>
              <div className="text-[12px] text-ink-muted">
                {isNameShared ? `${account.address} · ${status}` : status}
              </div>
            </div>
            <ToggleSwitch
              checked={isOn}
              onChange={(next) => props.onChange(account.id, next)}
              label={
                isNameShared
                  ? `Show ${account.label} (${account.address})`
                  : `Show ${account.label}`
              }
            />
          </div>
        );
      })}
    </div>
  );
}
