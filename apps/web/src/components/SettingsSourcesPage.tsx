import { ChevronRight } from "lucide-react";
import { useEffect, useRef } from "react";

import { isPlaceholderAccount } from "@airdust/shared/accountKey";

import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { useChatSignIn } from "../lib/useChatSignIn.ts";
import type { ConfiguredSourceId, SourceStatusSummary } from "../lib/workspaceTypes.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { SettingsPageFrame } from "./ui/settings-page-frame.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

function SignInButton(props: { readonly ws: Workspace; readonly source: "teams" | "slack" }) {
  const { isSigningIn, signIn } = useChatSignIn(props.ws, props.source);
  const isNew = !props.ws.accounts.some(
    (account) => account.source === props.source && !isPlaceholderAccount(account.id),
  );
  const label = props.source === "slack" && isNew ? "Add" : "Sign in";
  return (
    <ActionButton
      tone={label === "Add" ? "soft" : "primary"}
      disabled={isSigningIn}
      onClick={() => signIn()}
    >
      {isSigningIn ? "Signing in" : label}
    </ActionButton>
  );
}

function SourceRow(props: {
  readonly ws: Workspace;
  readonly source: SourceStatusSummary;
  readonly takesFocus: boolean;
  readonly onOpen: () => void;
}) {
  const { source, takesFocus } = props;
  const { id } = source;
  const buttonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (takesFocus) buttonRef.current?.focus({ preventScroll: true });
  }, [takesFocus]);
  return (
    <div className="flex min-h-[58px] items-center gap-3 border-b border-hairline text-[14.5px] leading-5 last:border-b-0">
      <button
        ref={buttonRef}
        type="button"
        onClick={props.onOpen}
        className="group flex h-[57px] min-w-0 flex-1 cursor-pointer items-center gap-3.5 rounded-[10px] text-left"
      >
        <SourceBrandIcon kind={id} size={28} />
        <span
          className={`shrink-0 font-semibold decoration-[color-mix(in_oklab,var(--ink)_30%,transparent)] underline-offset-[3px] group-hover:underline ${
            source.state === "off" ? "text-ink-muted" : "text-ink"
          }`}
        >
          {source.name}
        </span>
        <span className="min-w-0 truncate text-[13.5px] text-ink-muted tabular-nums">
          {source.summary}
        </span>
      </button>
      {(id === "teams" || id === "slack") && source.state === "signed_out" && (
        <SignInButton ws={props.ws} source={id} />
      )}
      <ChevronRight
        size={16}
        strokeWidth={2}
        aria-hidden="true"
        className="shrink-0 text-ink-muted"
      />
    </div>
  );
}

/** Every app Airdust reads, what it reads of it, and the way to its own page. */
export function SettingsSourcesPage(props: {
  readonly ws: Workspace;
  /** The page that was just left, whose row gets the focus back. */
  readonly leftSource: ConfiguredSourceId | undefined;
  readonly onOpen: (source: ConfiguredSourceId) => void;
}) {
  return (
    <SettingsPageFrame title="Sources">
      {props.ws.sources.map((source) => (
        <SourceRow
          key={source.id}
          ws={props.ws}
          source={source}
          takesFocus={source.id === props.leftSource}
          onOpen={() => props.onOpen(source.id)}
        />
      ))}
    </SettingsPageFrame>
  );
}
