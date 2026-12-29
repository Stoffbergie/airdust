// @effect-diagnostics cryptoRandomUUID:off
import { useState } from "react";

import type { EventFormTarget } from "../../lib/event/eventForm.ts";
import type { SavedEvent } from "../../lib/event/eventFormApp.ts";
import { settleTitle } from "../../lib/event/formState.ts";
import { saveEventForm } from "../../lib/event/saveEventForm.ts";
import { type EventFormContext, useEventForm } from "../../lib/event/useEventForm.ts";
import { AllowCalendarChanges } from "../AllowCalendarChanges.tsx";
import { ActionButton } from "../ui/action-button.tsx";
import { PaneDialog } from "../ui/pane-dialog.tsx";
import { EventFormDay } from "./EventFormDay.tsx";
import { EventFormFields } from "./EventFormFields.tsx";
import { EventFormTitle } from "./EventFormTitle.tsx";

interface EventFormProps {
  readonly target: EventFormTarget;
  readonly context: EventFormContext;
  readonly onSaved: (saved: SavedEvent) => void;
  readonly onClose: () => void;
}

function OpenEventForm({ target, context, onSaved, onClose }: EventFormProps) {
  const view = useEventForm(target, context);
  const [isSaving, setIsSaving] = useState(false);
  const [sendId] = useState(() => crypto.randomUUID());
  const isNew = target.kind === "new";

  const save = async () => {
    if (!view.canSave || isSaving) return;
    setIsSaving(true);
    const { title } = settleTitle(view.state).form;
    const oldAttached =
      isNew && target.event !== undefined && view.isMeeting && view.setup?.attached.length
        ? view.setup.attached
        : undefined;
    const form = { ...view.form, title, attached: view.form.attached ?? oldAttached };
    let eventId: string | undefined;
    try {
      const isSaved = await saveEventForm(form, {
        event: target.event,
        isNew,
        sendId,
        isMeeting: view.isMeeting,
        mailAccountId: form.mailAccountId ?? view.inviter.mail?.mailAccountId,
        withCall: view.withCall,
        useUtc: context.useUtc,
        onSavedEventId: (savedId) => {
          eventId = savedId;
        },
      });
      if (isSaved) onSaved({ accountId: form.accountId, startAt: form.times.startAt, eventId });
    } finally {
      setIsSaving(false);
    }
  };
  const newLabel = view.guests.length > 0 ? "Send invite" : "Add to calendar";

  return (
    <PaneDialog
      label={isNew ? "New event" : "Edit event"}
      isBusy={isSaving}
      onSubmit={() => void save()}
      onClose={onClose}
      title={<EventFormTitle view={view} useUtc={context.useUtc} />}
      side={<EventFormDay target={target} view={view} context={context} />}
      footer={
        <>
          <ActionButton tone="ghost" size="lg" onClick={onClose}>
            Cancel
          </ActionButton>
          <ActionButton type="submit" size="lg" disabled={!view.canSave || isSaving}>
            {isNew ? newLabel : "Save changes"}
          </ActionButton>
        </>
      }
    >
      <EventFormFields target={target} view={view} context={context} />
    </PaneDialog>
  );
}

/** Makes or changes an event, beside the day it is on. Asks first when it may not do that yet. */
export function EventForm(
  props: EventFormProps & {
    readonly canWrite: boolean;
    readonly onAllowWriteback: () => Promise<boolean>;
  },
) {
  if (props.canWrite) return <OpenEventForm {...props} />;
  return (
    <PaneDialog
      label={props.target.kind === "new" ? "New event" : "Edit event"}
      onSubmit={() => undefined}
      onClose={props.onClose}
    >
      <div className="flex flex-col items-start gap-3.5 text-[14px] leading-5 text-ink-secondary">
        <AllowCalendarChanges onAllow={props.onAllowWriteback} onCancel={props.onClose} />
      </div>
    </PaneDialog>
  );
}
