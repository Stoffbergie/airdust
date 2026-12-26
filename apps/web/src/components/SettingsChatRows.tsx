import { AtSign } from "lucide-react";

import { isPlaceholderAccount } from "@airdust/shared/accountKey";

import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { useChatSignIn } from "../lib/useChatSignIn.ts";
import type { AccountSummary } from "../lib/workspaceTypes.ts";
import { SafetySwitchRow } from "./SafetySwitchRow.tsx";
import { SourcePartRows } from "./SourcePartRows.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { SettingGroup, SettingRow } from "./ui/setting-row.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

interface ChatRowsProps {
  readonly ws: Workspace;
  readonly source: "teams" | "slack";
}

const DIRECT_LABEL = "Direct messages and mentions";
const FIRST_SIGN_IN = { teams: "Sign in", slack: "Add Slack" };
const KEYCHAIN_NOTE = "If macOS asks, choose Always Allow";

function DirectMessagesRow({ ws, source }: ChatRowsProps) {
  const config = ws.sourceConfigs?.[source];
  if (config === undefined) return null;
  return (
    <SettingRow
      name={DIRECT_LABEL}
      note="Off keeps them in Chats only"
      icon={<AtSign size={16} strokeWidth={1.7} aria-hidden="true" />}
    >
      <ToggleSwitch
        checked={config.channels.dms}
        onChange={(dms) => ws.saveSourceConfig(source, { channels: { dms } })}
        label={DIRECT_LABEL}
      />
    </SettingRow>
  );
}

function isSignedIn({ enabled, freshness }: AccountSummary): boolean {
  return enabled && freshness !== "reconnect_required" && freshness !== "permission_required";
}

function ChatAccountRow(props: {
  readonly account: AccountSummary;
  readonly isNameShared: boolean;
  readonly isSigningInThis: boolean;
  readonly isAnySigningIn: boolean;
  readonly onSignIn: () => void;
  readonly onSignOut: () => void;
}) {
  const { account, isNameShared, isSigningInThis, isAnySigningIn } = props;
  const name = account.label || account.displayName;
  const detail = account.address !== "" && account.address !== name ? account.address : undefined;
  const targetLabel = isNameShared && detail !== undefined ? `${name} (${detail})` : name;
  if (isSignedIn(account)) {
    return (
      <SettingRow name={name} note={detail}>
        <ActionButton
          tone="soft"
          aria-label={`Sign out of ${targetLabel}`}
          onClick={props.onSignOut}
        >
          Sign out
        </ActionButton>
      </SettingRow>
    );
  }
  const status = isSigningInThis ? KEYCHAIN_NOTE : "Not signed in";
  const note = isNameShared && detail !== undefined ? `${detail} · ${status}` : status;
  return (
    <SettingRow name={name} note={note}>
      <div className="flex items-center gap-2">
        {account.enabled && (
          <ActionButton
            tone="soft"
            disabled={isSigningInThis}
            aria-label={`Sign out of ${targetLabel}`}
            onClick={props.onSignOut}
          >
            Sign out
          </ActionButton>
        )}
        <ActionButton
          aria-label={`Sign in to ${targetLabel}`}
          disabled={isAnySigningIn}
          onClick={props.onSignIn}
        >
          {isSigningInThis ? "Signing in" : "Sign in"}
        </ActionButton>
      </div>
    </SettingRow>
  );
}

function ChatAccountsGroup({ ws, source }: ChatRowsProps) {
  const { isSigningIn, signingInTarget, signIn, cancelSignIn } = useChatSignIn(ws, source);
  const accounts = ws.accounts.filter(
    (account) => account.source === source && !isPlaceholderAccount(account.id),
  );
  return (
    <SettingGroup heading="Account">
      {accounts.map((account) => {
        const accountName = account.label || account.displayName;
        const isNameShared = accounts.some(
          (other) => other.id !== account.id && (other.label || other.displayName) === accountName,
        );
        return (
          <ChatAccountRow
            key={account.id}
            account={account}
            isNameShared={isNameShared}
            isSigningInThis={signingInTarget === account.id || signingInTarget === ""}
            isAnySigningIn={isSigningIn}
            onSignIn={() => signIn(account.id)}
            onSignOut={() => {
              cancelSignIn(account.id);
              void ws.updateAccount({ accountId: account.id, enabled: false });
            }}
          />
        );
      })}
      {accounts.length === 0 && (
        <SettingRow name="Not signed in" note={isSigningIn ? KEYCHAIN_NOTE : undefined}>
          <ActionButton disabled={isSigningIn} onClick={() => signIn()}>
            {isSigningIn ? "Signing in" : FIRST_SIGN_IN[source]}
          </ActionButton>
        </SettingRow>
      )}
    </SettingGroup>
  );
}

/** What of Teams or Slack comes in, what others are told, and which accounts are signed in. */
export function SettingsChatRows({ ws, source }: ChatRowsProps) {
  return (
    <>
      <SettingGroup>
        <DirectMessagesRow ws={ws} source={source} />
        <SourcePartRows source={source} revision={ws.revision} />
      </SettingGroup>
      <SettingGroup heading="Notifications">
        <SafetySwitchRow ws={ws} permission="allowChatReadMarks" />
      </SettingGroup>
      <ChatAccountsGroup ws={ws} source={source} />
    </>
  );
}
