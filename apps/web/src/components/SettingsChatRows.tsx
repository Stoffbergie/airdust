import { AtSign } from "lucide-react";
import { type RefObject, useEffect, useRef } from "react";

import type { ChatSourceId } from "@airdust/contracts";
import { isPlaceholderAccount } from "@airdust/shared/accountKey";

import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { useChatSignIn } from "../lib/useChatSignIn.ts";
import { useOptimisticToggle } from "../lib/useOptimisticToggle.ts";
import { useRestoreButtonFocus } from "../lib/useRestoreButtonFocus.ts";
import type { AccountSummary } from "../lib/workspaceTypes.ts";
import { SafetySwitchRow } from "./SafetySwitchRow.tsx";
import { SourcePartRows } from "./SourcePartRows.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { SettingGroup, SettingRow } from "./ui/setting-row.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

interface ChatRowsProps {
  readonly ws: Workspace;
  readonly source: ChatSourceId;
}

const DIRECT_LABEL = "Direct messages and mentions";
const FIRST_SIGN_IN = { teams: "Sign in", slack: "Add Slack", whatsapp: "Connect" };
const KEYCHAIN_NOTE = "If macOS asks, choose Always Allow";

function DirectMessagesRow({ ws, source }: ChatRowsProps) {
  const config = ws.sourceConfigs?.[source];
  const dmsToggle = useOptimisticToggle({
    key: `${source}:dms`,
    value: config?.channels.dms ?? true,
    revision: ws.revision,
    onToggle: (dms) => ws.saveSourceConfig(source, { channels: { dms } }),
  });
  if (config === undefined) return null;
  return (
    <SettingRow
      name={DIRECT_LABEL}
      note="Off keeps them in Chats only"
      icon={<AtSign size={16} strokeWidth={1.7} aria-hidden="true" />}
    >
      <ToggleSwitch checked={dmsToggle.checked} onChange={dmsToggle.toggle} label={DIRECT_LABEL} />
    </SettingRow>
  );
}

function isSignedIn({ enabled, freshness }: AccountSummary): boolean {
  return enabled && freshness !== "reconnect_required" && freshness !== "permission_required";
}

function AccountSignInAction(props: {
  readonly targetLabel: string;
  readonly isSigningInThis: boolean;
  readonly isAnySigningIn: boolean;
  readonly buttonRef: RefObject<HTMLButtonElement | null>;
  readonly onSignIn: () => void;
}) {
  if (props.isSigningInThis) {
    return (
      <span aria-live="polite" className="px-2 text-[13.5px] font-medium text-ink-muted">
        Signing in
      </span>
    );
  }
  if (props.isAnySigningIn) {
    return (
      <button
        type="button"
        disabled
        aria-label={`Sign in to ${props.targetLabel}`}
        className="inline-flex h-[34px] shrink-0 cursor-not-allowed items-center justify-center rounded-full bg-soft px-[15px] text-[13.5px] font-semibold whitespace-nowrap text-ink-muted"
      >
        Sign in
      </button>
    );
  }
  return (
    <ActionButton
      ref={props.buttonRef}
      aria-label={`Sign in to ${props.targetLabel}`}
      onClick={props.onSignIn}
    >
      Sign in
    </ActionButton>
  );
}

function useRestoreAccountActionFocus(isBusy: boolean, signedIn: boolean, enabled: boolean) {
  const { buttonRef, rememberFocus } = useRestoreButtonFocus(isBusy);
  const restoreOnFlipRef = useRef(false);
  const prevRef = useRef({ isBusy, signedIn, enabled });

  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = { isBusy, signedIn, enabled };
    if (!restoreOnFlipRef.current) return;
    if (prev.signedIn !== signedIn || prev.enabled !== enabled) {
      restoreOnFlipRef.current = false;
      if (document.activeElement === document.body) buttonRef.current?.focus();
      return;
    }
    if (prev.isBusy && !isBusy) restoreOnFlipRef.current = false;
  }, [buttonRef, enabled, isBusy, signedIn]);

  return {
    buttonRef,
    rememberActionFocus: (target: HTMLElement) => {
      if (document.activeElement === target) restoreOnFlipRef.current = true;
    },
    rememberSignInFocus: () => {
      if (rememberFocus()) restoreOnFlipRef.current = true;
    },
  };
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
  const signedIn = isSignedIn(account);
  const { buttonRef, rememberActionFocus, rememberSignInFocus } = useRestoreAccountActionFocus(
    isSigningInThis,
    signedIn,
    account.enabled,
  );
  const name = account.label || account.displayName;
  const detail = account.address !== "" && account.address !== name ? account.address : undefined;
  const targetLabel = isNameShared && detail !== undefined ? `${name} (${detail})` : name;
  if (signedIn) {
    return (
      <SettingRow name={name} note={detail}>
        <ActionButton
          ref={buttonRef}
          tone="soft"
          aria-label={`Sign out of ${targetLabel}`}
          onClick={(event) => {
            rememberActionFocus(event.currentTarget);
            props.onSignOut();
          }}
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
        {account.enabled && !isSigningInThis && (
          <ActionButton
            tone="soft"
            aria-label={`Turn off ${targetLabel}`}
            onClick={(event) => {
              rememberActionFocus(event.currentTarget);
              props.onSignOut();
            }}
          >
            Turn off
          </ActionButton>
        )}
        <AccountSignInAction
          targetLabel={targetLabel}
          isSigningInThis={isSigningInThis}
          isAnySigningIn={isAnySigningIn}
          buttonRef={buttonRef}
          onSignIn={() => {
            rememberSignInFocus();
            props.onSignIn();
          }}
        />
      </div>
    </SettingRow>
  );
}

function EmptyChatAccountRow(props: {
  readonly source: ChatSourceId;
  readonly isSigningIn: boolean;
  readonly onKeyboardSignIn: () => void;
  readonly onSignIn: () => void;
}) {
  const { buttonRef, rememberFocus } = useRestoreButtonFocus(props.isSigningIn);
  return (
    <SettingRow name="Not signed in" note={props.isSigningIn ? KEYCHAIN_NOTE : undefined}>
      {props.isSigningIn ? (
        <span aria-live="polite" className="px-2 text-[13.5px] font-medium text-ink-muted">
          Signing in
        </span>
      ) : (
        <ActionButton
          ref={buttonRef}
          onClick={() => {
            if (rememberFocus()) props.onKeyboardSignIn();
            props.onSignIn();
          }}
        >
          {FIRST_SIGN_IN[props.source]}
        </ActionButton>
      )}
    </SettingRow>
  );
}

function needsFreshSignIn({ freshness }: AccountSummary): boolean {
  return freshness === "reconnect_required" || freshness === "permission_required";
}

function useRestoreFirstAccountFocus(accountCount: number, isSigningIn: boolean) {
  const groupRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef(false);
  useEffect(() => {
    if (!restoreRef.current) return;
    if (accountCount > 0) {
      restoreRef.current = false;
      if (document.activeElement === document.body) {
        groupRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
      }
    } else if (!isSigningIn) {
      restoreRef.current = false;
    }
  }, [accountCount, isSigningIn]);
  return {
    groupRef,
    markKeyboardSignIn: () => {
      restoreRef.current = true;
    },
  };
}

function ChatAccountsGroup({ ws, source }: ChatRowsProps) {
  const { isSigningIn, signingInTarget, signIn, cancelSignIn } = useChatSignIn(ws, source);
  const accounts = ws.accounts.filter(
    (account) => account.source === source && !isPlaceholderAccount(account.id),
  );
  const isOffline = ws.snapshot?.network?.state === "offline";
  const { groupRef, markKeyboardSignIn } = useRestoreFirstAccountFocus(
    accounts.length,
    isSigningIn,
  );
  return (
    <div ref={groupRef}>
      <SettingGroup heading="Account">
        {accounts.map((account) => {
          const accountName = account.label || account.displayName;
          const isNameShared = accounts.some(
            (other) =>
              other.id !== account.id && (other.label || other.displayName) === accountName,
          );
          const canRestoreLocally = !account.enabled && !needsFreshSignIn(account) && isOffline;
          return (
            <ChatAccountRow
              key={account.id}
              account={account}
              isNameShared={isNameShared}
              isSigningInThis={signingInTarget === account.id || signingInTarget === ""}
              isAnySigningIn={isSigningIn}
              onSignIn={() =>
                canRestoreLocally
                  ? void ws.updateAccount({ accountId: account.id, enabled: true })
                  : signIn(account.id)
              }
              onSignOut={() => {
                cancelSignIn(account.id);
                void ws.updateAccount({ accountId: account.id, enabled: false });
              }}
            />
          );
        })}
        {accounts.length === 0 && (
          <EmptyChatAccountRow
            source={source}
            isSigningIn={isSigningIn}
            onKeyboardSignIn={markKeyboardSignIn}
            onSignIn={() => signIn()}
          />
        )}
      </SettingGroup>
    </div>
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
