import type { ComponentProps } from "react";

import { Icon } from "./icons/icon.tsx";

/** A filled field that looks through the list under it as is typed. */
export function SearchField({
  label,
  onSearch,
  ...input
}: Omit<ComponentProps<"input">, "type" | "onChange" | "className"> & {
  readonly label: string;
  readonly value: string;
  readonly onSearch: (query: string) => void;
}) {
  return (
    <label className="flex h-[38px] min-w-0 items-center gap-2.5 rounded-[10px] bg-soft px-3 text-ink-muted">
      <Icon name="search" />
      <input
        {...input}
        type="text"
        aria-label={label}
        placeholder={label}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => onSearch(event.target.value)}
        className="min-w-0 flex-1 border-0 bg-transparent p-0 text-[14px] text-ink outline-none placeholder:text-ink-muted focus-visible:outline-none"
      />
    </label>
  );
}
