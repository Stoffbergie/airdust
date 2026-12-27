import { ChevronDown, Search, UsersRound } from "lucide-react";
import { type KeyboardEvent, useState } from "react";

import type { MailPerson } from "@airdust/contracts";

import { findPeople } from "../lib/mailPeople.ts";
import { MailPersonRow } from "./MailPersonRow.tsx";
import { HoverGlide } from "./ui/hover-glide.tsx";

const LISTED_AT_MOST = 6;

function focusAtOnce(input: HTMLInputElement | null): void {
  input?.focus();
}

function PeopleSearch({ people }: { readonly people: ReadonlyArray<MailPerson> }) {
  const [query, setQuery] = useState("");
  const found = findPeople(people, query);
  const clearFirst = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || query === "") return;
    event.stopPropagation();
    setQuery("");
  };
  return (
    <div>
      <label className="mx-2 mt-1.5 mb-1 flex h-8 items-center gap-2 rounded-[9px] bg-surface-sunk px-2.5 text-ink-muted">
        <Search size={14} aria-hidden="true" />
        <input
          ref={focusAtOnce}
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={clearFirst}
          placeholder="Find someone"
          aria-label="Find someone"
          className="min-w-0 flex-1 bg-transparent text-[13.5px] text-ink outline-none placeholder:text-ink-muted"
        />
      </label>
      <div className="relative isolate h-[228px] overflow-y-auto">
        <HoverGlide rows="button" className="rounded-[8px] bg-surface-selected" />
        {found.map((person) => (
          <div
            key={person.email}
            className="[contain-intrinsic-size:auto_32px] [content-visibility:auto]"
          >
            <MailPersonRow person={person} />
          </div>
        ))}
        {found.length === 0 && <p className="px-2 py-1.5 text-ink-muted">Nobody by that name</p>}
      </div>
    </div>
  );
}

/** The people a mail went to. Many of them are one line, which opens to a list to search. */
export function MailPeople({ people }: { readonly people: ReadonlyArray<MailPerson> }) {
  const [isOpen, setIsOpen] = useState(false);
  if (people.length <= LISTED_AT_MOST) {
    return (
      <div className="relative isolate">
        <HoverGlide rows="button" className="rounded-[8px] bg-surface-selected" />
        {people.map((person) => (
          <MailPersonRow key={person.email} person={person} />
        ))}
      </div>
    );
  }
  return (
    <>
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
        className="flex w-full cursor-pointer items-center gap-[9px] rounded-[8px] px-2 py-1 text-left hover:bg-surface-selected"
      >
        <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-selected text-ink-secondary">
          <UsersRound size={13} strokeWidth={2} aria-hidden="true" />
        </span>
        <span className="font-medium text-ink">{people.length} people</span>
        <ChevronDown
          size={14}
          strokeWidth={2.2}
          aria-hidden="true"
          className={`ml-auto text-ink-muted transition-transform duration-[180ms] motion-reduce:transition-none ${isOpen ? "rotate-180" : ""}`}
        />
      </button>
      {isOpen && <PeopleSearch people={people} />}
    </>
  );
}
