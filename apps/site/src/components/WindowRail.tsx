import type { ReactNode } from "react";

import { INBOX } from "../data/inbox.ts";
import { LineIcon } from "./LineIcon.tsx";

interface RailEntry {
  readonly kind: "inbox" | "chats" | "calendar" | "reminders";
  readonly label: string;
  readonly icon: ReactNode;
}

const RAIL: ReadonlyArray<RailEntry> = [
  {
    kind: "inbox",
    label: "Inbox",
    icon: <path d="M3 13h5l1.5 3h5L16 13h5M5 5h14l2 8v6H3v-6z" />,
  },
  { kind: "chats", label: "Chats", icon: <path d="M4 5h16v11H10l-4 4v-4H4z" /> },
  {
    kind: "calendar",
    label: "Calendar",
    icon: (
      <>
        <rect x="4" y="5" width="16" height="15" rx="2.5" />
        <path d="M4 10h16M8 3v4M16 3v4" />
      </>
    ),
  },
  {
    kind: "reminders",
    label: "Reminders",
    icon: (
      <>
        <rect x="4" y="4" width="16" height="16" rx="4" />
        <path d="m8.5 12 2.5 2.5 4.5-5" />
      </>
    ),
  },
];

function countOf(kind: RailEntry["kind"]): number {
  return INBOX.filter((entry) => kind === "inbox" || entry.kind === kind).length;
}

export function WindowRail() {
  return (
    <aside aria-label="Parts of the app">
      <div className="lights">
        <i />
        <i />
        <i />
      </div>
      <ul>
        {RAIL.map(({ kind, label, icon }) => (
          <li key={kind}>
            <button type="button" data-only={kind} aria-pressed={kind === "inbox"}>
              <LineIcon size={18} weight={1.8}>
                {icon}
              </LineIcon>
              <span>{label}</span>
              <small>{countOf(kind)}</small>
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
}
