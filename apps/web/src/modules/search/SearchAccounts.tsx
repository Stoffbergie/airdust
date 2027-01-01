import { chatAppOf } from "../../ui/icons/avatar-marks.tsx";
import { SourceBrandIcon } from "../../ui/icons/source-brand-icon.tsx";
import type { AccountSummary } from "../../workspace/workspaceTypes.ts";

const ALL_ACCOUNTS = { id: undefined, name: "All", app: undefined };

/** Keeps the chats to one account. The cursor stays in the search field when one is clicked. */
export function SearchAccounts(props: {
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly chosenId: string | undefined;
  readonly onChoose: (accountId: string | undefined) => void;
}) {
  const { accounts, chosenId, onChoose } = props;
  if (accounts.length < 2) return null;
  const choices = [
    ALL_ACCOUNTS,
    ...accounts.map(({ id, label, address, source }) => ({
      id,
      name: label || address,
      app: chatAppOf(source),
    })),
  ];
  return (
    <div role="group" aria-label="Accounts" className="flex shrink-0 flex-wrap gap-1 px-5 pb-2">
      {choices.map(({ id, name, app }) => (
        <button
          key={id ?? "all"}
          type="button"
          tabIndex={-1}
          aria-pressed={id === chosenId}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onChoose(id)}
          className={`inline-flex h-7 max-w-[220px] cursor-pointer items-center gap-1.5 rounded-[9px] px-2.5 text-[13px] font-medium ${
            id === chosenId ? "bg-soft-strong text-ink" : "text-ink-muted hover:text-ink"
          }`}
        >
          {app !== undefined && <SourceBrandIcon kind={app} size={13} />}
          <span className="truncate">{name}</span>
        </button>
      ))}
    </div>
  );
}
