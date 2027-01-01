import { type RefObject, useEffect, useRef } from "react";

import type { ChatSourceId } from "@airdust/contracts";
import { isPlaceholderAccount } from "@airdust/shared/accounts/accountKey";

import { useRestoreButtonFocus } from "../../ui/behaviour/useRestoreButtonFocus.ts";
import { ActionButton } from "../../ui/controls/action-button.tsx";
import { ToggleSwitch } from "../../ui/controls/toggle-switch.tsx";
import { Icon } from "../../ui/icons/icon.tsx";
import { SettingGroup, SettingRow } from "../../ui/setting-row.tsx";
import type { useAirdustWorkspace } from "../../workspace/useAirdustWorkspace.ts";
import type { AccountSummary } from "../../workspace/workspaceTypes.ts";
import { ChatSignInWaitRow } from "../accounts/connect/ChatSignInWaitRow.tsx";
import {
  CHAT_SIGN_IN_WORDS,
  describeSignedOut,
  describeSignInWait,
  needsFreshSignIn,
} from "../accounts/connect/chatSignInWords.ts";
import { EmptyChatAccountRow } from "../accounts/connect/EmptyChatAccountRow.tsx";
import { type ChatSignInWait, useChatSignIn } from "../accounts/connect/useChatSignIn.ts";
import { SourcePartRows } from "../accounts/SourcePartRows.tsx";
import { WhatsAppSendingRows } from "../whatsapp/WhatsAppSendingRows.tsx";
import { useOptimisticToggle } from "./useOptimisticToggle.ts";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

interface ChatRowsProps {
  readonly ws: Workspace;
  readonly source: ChatSourceId;
}

const DIRECT_LABEL = "Direct messages and mentions";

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
      detail="When off, they do not come in as new"
      icon={<Icon name="at" />}
    >
      <ToggleSwitch checked={dmsToggle.checked} onChange={dmsToggle.toggle} label={DIRECT_LABEL} />
    </SettingRow>
  );
}

function isSignedIn(account: AccountSummary): boolean {
  return account.enabled && !needsFreshSignIn(account);
}

function AccountSignInAction(props: {
  readonly source: ChatSourceId;
  readonly targetLabel: string;
  readonly isOn: boolean;
  readonly isSigningInThis: boolean;
  readonly isAnySigningIn: boolean;
  readonly buttonRef: RefObject<HTMLButtonElement | null>;
  readonly onSignIn: () => void;
}) {
  const words = CHAT_SIGN_IN_WORDS[props.source];
  const label = props.isOn ? words.retry : words.signIn;
  const spokenLabel = `${props.isOn ? words.retryWith : words.signInTo} ${props.targetLabel}`;
  if (props.isSigningInThis) {
    return (
      <span aria-live="polite" className="px-2 text-[13.5px] font-medium text-ink-muted">
        {words.busyLabel}
      </span>
    );
  }
  if (props.isAnySigningIn) {
    return (
      <button
        type="button"
        disabled
        aria-label={spokenLabel}
        className="inline-flex h-[34px] shrink-0 cursor-not-allowed items-center justify-center rounded-full bg-soft px-[15px] text-[13.5px] font-semibold whitespace-nowrap text-ink-muted"
      >
        {label}
      </button>
    );
  }
  return (
    <ActionButton ref={props.buttonRef} aria-label={spokenLabel} onClick={props.onSignIn}>
      {label}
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

function CatchingUpNote({ account }: { readonly account: AccountSummary }) {
  if (account.freshness !== "unavailable") return null;
  return (
    <span role="status" className="text-[13.5px] text-ink-muted">
      Catching up
    </span>
  );
}

function ChatAccountRow(props: {
  readonly source: ChatSourceId;
  readonly account: AccountSummary;
  readonly isNameShared: boolean;
  readonly isSigningInThis: boolean;
  readonly isAnySigningIn: boolean;
  readonly wait: ChatSignInWait | undefined;
  readonly failureReason: string | undefined;
  readonly onSignIn: () => void;
  readonly onSignOut: () => void;
}) {
  const { account, isNameShared, isSigningInThis, isAnySigningIn, wait } = props;
  const words = CHAT_SIGN_IN_WORDS[props.source];
  const signedIn = isSignedIn(account);
  const { buttonRef, rememberActionFocus, rememberSignInFocus } = useRestoreAccountActionFocus(
    isSigningInThis || wait !== undefined,
    signedIn,
    account.enabled,
  );
  const name = account.label || account.displayName;
  const detail = account.address !== "" && account.address !== name ? account.address : undefined;
  const targetLabel = isNameShared && detail !== undefined ? `${name} (${detail})` : name;
  if (signedIn) {
    return (
      <SettingRow name={name} note={detail}>
        <CatchingUpNote account={account} />
        <ActionButton
          ref={buttonRef}
          tone="soft"
          aria-label={`${words.signOutOf} ${targetLabel}`}
          onClick={(event) => {
            rememberActionFocus(event.currentTarget);
            props.onSignOut();
          }}
        >
          {words.signOut}
        </ActionButton>
      </SettingRow>
    );
  }
  const status = isSigningInThis ? words.busyNote : describeSignedOut(account, words);
  const note = [isNameShared ? detail : undefined, status].filter(Boolean).join(" · ");
  if (wait !== undefined) {
    return (
      <ChatSignInWaitRow
        name={name}
        note={isNameShared ? detail : undefined}
        source={props.source}
        help={describeSignInWait(props.source, targetLabel, wait.hasOthers)}
        wait={wait}
      />
    );
  }
  return (
    <SettingRow name={name} note={note} detail={isSigningInThis ? undefined : props.failureReason}>
      <div className="flex max-w-full flex-wrap items-center gap-2">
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
          source={props.source}
          targetLabel={targetLabel}
          isOn={account.enabled}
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
  const { isSigningIn, signingInTarget, signIn, cancelSignIn, findFailure, findWait } =
    useChatSignIn(ws, source);
  const accounts = ws.accounts.filter(
    (account) => account.source === source && !isPlaceholderAccount(account.id),
  );
  const isOffline = ws.snapshot?.network?.state === "offline";
  const { groupRef, markKeyboardSignIn } = useRestoreFirstAccountFocus(
    accounts.length,
    isSigningIn,
  );
  return (
    <SettingGroup heading="Account">
      <div ref={groupRef}>
        {accounts.map((account) => {
          const accountName = account.label || account.displayName;
          const isNameShared = accounts.some(
            (other) =>
              other.id !== account.id && (other.label || other.displayName) === accountName,
          );
          const canRestoreLocally =
            !account.enabled && !needsFreshSignIn(account) && isOffline && source !== "whatsapp";
          return (
            <ChatAccountRow
              key={account.id}
              source={source}
              account={account}
              isNameShared={isNameShared}
              isSigningInThis={signingInTarget === account.id || signingInTarget === ""}
              isAnySigningIn={isSigningIn}
              wait={findWait(account.id)}
              failureReason={findFailure(account.id)}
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
            wait={findWait("")}
            failureReason={findFailure("")}
            onKeyboardSignIn={markKeyboardSignIn}
            onSignIn={() => signIn()}
          />
        )}
      </div>
    </SettingGroup>
  );
}

/** Which accounts of a chat app are signed in, and what of it comes in. */
export function SettingsChatRows({ ws, source }: ChatRowsProps) {
  const hasWhatsApp =
    source === "whatsapp" &&
    ws.accounts.some((account) => account.source === source && !isPlaceholderAccount(account.id));
  return (
    <>
      <ChatAccountsGroup ws={ws} source={source} />
      <SettingGroup heading="Comes in as new">
        <DirectMessagesRow ws={ws} source={source} />
        <SourcePartRows source={source} revision={ws.revision} />
      </SettingGroup>
      {hasWhatsApp && <WhatsAppSendingRows />}
    </>
  );
}
