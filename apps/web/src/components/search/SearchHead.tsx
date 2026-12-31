import type { ComponentProps } from "react";

import { CHAT_KIND_LABELS, type ChatKind } from "../../lib/search/browseChats.ts";
import type { useBrowsedChats } from "../../lib/search/useBrowsedChats.ts";
import type { AccountSummary } from "../../lib/workspaceTypes.ts";
import { SearchAccounts } from "./SearchAccounts.tsx";
import { SearchField } from "./SearchField.tsx";

function namePlaceholder(kind: ChatKind | undefined, account: AccountSummary | undefined): string {
  if (kind !== undefined) return `Search ${CHAT_KIND_LABELS[kind].toLowerCase()}`;
  return account === undefined ? "Search" : `Search ${account.label || account.address}`;
}

/** What the search is kept to. Pressing it goes back to everything. */
function SearchScope(props: { readonly name: string; readonly onLeave: () => void }) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={`${props.name}, back to everything`}
      onMouseDown={(event) => event.preventDefault()}
      onClick={props.onLeave}
      className="inline-flex h-[30px] shrink-0 cursor-pointer items-center rounded-[9px] bg-soft-strong px-2.5 text-[14px] font-semibold text-ink"
    >
      {props.name}
    </button>
  );
}

interface SearchHeadProps extends Omit<
  ComponentProps<typeof SearchField>,
  "scope" | "placeholder" | "onKeyDown"
> {
  /** The one account the search looks in, or nothing for all of them. */
  readonly account: AccountSummary | undefined;
  readonly browsed: ReturnType<typeof useBrowsedChats>;
  readonly onLeaveKind: () => void;
  readonly onChooseAccount: (accountId: string | undefined) => void;
  readonly onKeyDown: ComponentProps<typeof SearchField>["onKeyDown"];
}

/**
 * The search field, and while the chats of one kind are open what they are kept to. There Backspace
 * before the text goes back, and Shift Tab goes to the next account.
 */
export function SearchHead(props: SearchHeadProps) {
  const { account, browsed, onLeaveKind, onChooseAccount, onKeyDown, ...field } = props;
  const { kind } = browsed;
  const handleKeyDown: SearchHeadProps["onKeyDown"] = (event) => {
    const goesBack = event.key === "Backspace" && field.text === "";
    const changesAccount = event.key === "Tab" && event.shiftKey;
    if (kind === undefined || (!goesBack && !changesAccount)) {
      onKeyDown(event);
      return;
    }
    event.preventDefault();
    if (goesBack) onLeaveKind();
    else onChooseAccount(browsed.nextAccountId);
  };
  return (
    <>
      <SearchField
        {...field}
        scope={
          kind !== undefined && <SearchScope name={CHAT_KIND_LABELS[kind]} onLeave={onLeaveKind} />
        }
        placeholder={namePlaceholder(kind, account)}
        keyHint={`${field.keyHint} ${browsed.hint}`.trim()}
        onKeyDown={handleKeyDown}
      />
      <SearchAccounts
        accounts={browsed.choices}
        chosenId={browsed.accountId}
        onChoose={onChooseAccount}
      />
    </>
  );
}
