import { useEffect, useRef, useState } from "react";

import type { CalendarAttachedItem } from "@airdust/contracts";

import type { EventFormTarget } from "../lib/event/eventForm.ts";
import type { EventFormContext } from "../lib/event/useEventForm.ts";
import {
  MAX_DRAWER_WIDTH,
  MIN_DRAWER_WIDTH,
  useResizableDrawerWidth,
} from "../lib/useResizableDrawerWidth.ts";
import { useShownEvent } from "../lib/useShownEvent.ts";
import type { CalendarEventItem, CalendarEventMutationInput } from "../lib/workspaceTypes.ts";
import { EventForm } from "./event/EventForm.tsx";
import { EventPanel } from "./event/EventPanel.tsx";
import { EventPanelHeader } from "./event/EventPanelHeader.tsx";
import { DrawerResizeHandle } from "./ui/drawer-resize-handle.tsx";
import { SideDrawer } from "./ui/side-drawer.tsx";

interface CalendarEventModalProps {
  readonly isOpen: boolean;
  readonly eventId: string;
  readonly event: CalendarEventItem | null | undefined;
  readonly formContext: EventFormContext;
  readonly canWrite: boolean;
  readonly onOpenInCalendar: (eventId: string) => Promise<void>;
  readonly onSaveEvent: (input: CalendarEventMutationInput) => Promise<boolean>;
  readonly onSelectEvent?: ((eventId: string) => void) | undefined;
  readonly onAllowWriteback: () => Promise<boolean>;
  readonly onShowCalendar: (accountId: string) => void;
  readonly onDeleteEvent: (eventId: string) => Promise<boolean>;
  readonly onDiscardKeptEdit: (eventId: string) => Promise<boolean>;
  readonly onMessage: (event: CalendarEventItem) => void;
  readonly onOpenAttached: (item: CalendarAttachedItem) => void;
  readonly onClose: () => void;
}

/** Whether an older version kept the event in Airdust alone, so it has yet to get a calendar. */
function isInNoCalendar(ev: CalendarEventItem): boolean {
  return ev.onlyInAirdust && ev.id.startsWith("ev-local-");
}

function toFormTarget(event: CalendarEventItem): EventFormTarget {
  if (!isInNoCalendar(event)) return { kind: "existing", event };
  return { kind: "new", event, times: event, accountId: event.accountId };
}

/** Leaves an Escape alone that already closed something in front, like the editor. */
function useCloseOnEscape(isActive: boolean, onClose: () => void): void {
  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, isActive]);
}

/** Calls an action only while this drawer still holds the current event. */
function useWhileCurrent<Args extends ReadonlyArray<unknown>>(
  isCurrent: boolean,
  action: (...args: Args) => void,
): (...args: Args) => void {
  const isStillCurrent = useRef(isCurrent);
  useEffect(() => {
    isStillCurrent.current = isCurrent;
    return () => {
      isStillCurrent.current = false;
    };
  }, [isCurrent]);
  return (...args: Args) => {
    if (isStillCurrent.current) action(...args);
  };
}

/**
 * The opened event. Its editor holds a copy, so it stays when the event goes away meanwhile. Once
 * another event is chosen it is no longer current, and nothing here can be changed.
 */
function EventDetails(props: {
  readonly view: CalendarEventModalProps;
  readonly event: CalendarEventItem | null;
  readonly isOpen: boolean;
  readonly isCurrent: boolean;
}) {
  const { view, event, isOpen, isCurrent } = props;
  const [editing, setEditing] = useState<CalendarEventItem | null>(null);
  const closeIfOpen = useWhileCurrent(isCurrent, view.onClose);
  const followEventId = useWhileCurrent(isCurrent, (eventId: string) => {
    view.onSelectEvent?.(eventId);
  });
  const editorEvent = isOpen ? editing : null;
  useCloseOnEscape(isOpen && editorEvent === null, view.onClose);

  return (
    <>
      {event === null ? (
        <>
          <EventPanelHeader onClose={view.onClose} />
          <p className="px-[22px] text-[14px] text-ink-secondary">
            This event is no longer in your calendar.
          </p>
        </>
      ) : (
        <EventPanel
          event={event}
          context={view.formContext}
          canWrite={view.canWrite}
          isCurrent={isCurrent}
          isInNoCalendar={isInNoCalendar(event)}
          onAllowWriteback={view.onAllowWriteback}
          onEdit={() => setEditing(event)}
          onClose={view.onClose}
          onDone={closeIfOpen}
          onSavedEventId={followEventId}
          onDeleteEvent={view.onDeleteEvent}
          onSaveToCalendar={(id) => view.onSaveEvent({ id })}
          onDiscardKeptEdit={view.onDiscardKeptEdit}
          onOpenInCalendar={view.onOpenInCalendar}
          onMessage={view.onMessage}
          onOpenAttached={view.onOpenAttached}
        />
      )}
      {editorEvent !== null && (
        <EventForm
          target={toFormTarget(editorEvent)}
          context={view.formContext}
          canWrite={view.canWrite}
          onAllowWriteback={view.onAllowWriteback}
          onClose={() => setEditing(null)}
          onSaved={({ accountId }) => {
            if (toFormTarget(editorEvent).kind === "new") view.onShowCalendar(accountId);
            closeIfOpen();
          }}
        />
      )}
    </>
  );
}

/** The opened event at the right. It stays mounted, so another event takes its place at once. */
export function CalendarEventModal(props: CalendarEventModalProps) {
  const { isOpen, event, contentKey } = useShownEvent(props.isOpen, props.eventId, props.event);
  const { widthPx, startResize, stepResize } = useResizableDrawerWidth(isOpen);
  useCloseOnEscape(props.isOpen && !isOpen, props.onClose);
  return (
    <SideDrawer isOpen={isOpen} label={event?.title ?? "Event not found"} widthPx={widthPx}>
      <DrawerResizeHandle
        widthPx={widthPx}
        minWidth={MIN_DRAWER_WIDTH}
        maxWidth={MAX_DRAWER_WIDTH}
        onStartResize={startResize}
        onStepResize={stepResize}
      />
      {event !== undefined && (
        <EventDetails
          key={contentKey}
          view={props}
          event={event}
          isOpen={isOpen}
          isCurrent={isOpen && props.event !== undefined}
        />
      )}
    </SideDrawer>
  );
}
