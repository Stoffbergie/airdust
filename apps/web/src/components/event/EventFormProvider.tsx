import { type ReactNode, useState } from "react";

import type { EventFormTarget } from "../../lib/event/eventForm.ts";
import {
  type EventFormApp,
  EventFormAppContext,
  type SavedEvent,
} from "../../lib/event/eventFormApp.ts";
import type { useAirdustWorkspace } from "../../lib/useAirdustWorkspace.ts";
import { EventForm } from "./EventForm.tsx";

interface LargeForm {
  readonly target: EventFormTarget;
  readonly onSaved: (saved: SavedEvent) => void;
}

/** Lets events be made anywhere in the app, such as from a message. */
export function EventFormProvider(props: {
  readonly ws: ReturnType<typeof useAirdustWorkspace>;
  readonly children: ReactNode;
}) {
  const { ws } = props;
  const [large, setLarge] = useState<LargeForm>();
  const isSample = ws.snapshot?.mode === "local-fixtures";
  const app: EventFormApp = {
    context: {
      accounts: ws.accounts,
      contacts: ws.contacts,
      visibility: ws.calendarVisibility,
      allowSend: ws.snapshot?.allowSend === true,
      nowMs: ws.nowMs,
      useUtc: isSample,
      revision: ws.revision,
    },
    canWrite: ws.snapshot?.allowCalendarChanges === true || isSample,
    onAllowWriteback: () => ws.setSafetyMode({ allowCalendarChanges: true }),
    onShowCalendar: (accountId) => ws.calendarVisibility.setAccountsVisible([accountId], true),
    onOpenLarge: (target, onSaved) => setLarge({ target, onSaved }),
  };
  return (
    <EventFormAppContext value={app}>
      {props.children}
      {large !== undefined && (
        <EventForm
          target={large.target}
          context={app.context}
          canWrite={app.canWrite}
          onAllowWriteback={app.onAllowWriteback}
          onClose={() => setLarge(undefined)}
          onSaved={(saved) => {
            setLarge(undefined);
            large.onSaved(saved);
          }}
        />
      )}
    </EventFormAppContext>
  );
}
