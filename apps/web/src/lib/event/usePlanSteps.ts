// @effect-diagnostics cryptoRandomUUID:off
import { useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import type { EventForm, EventFormTarget } from "./eventForm.ts";
import type { EventFormApp } from "./eventFormApp.ts";
import { rememberCalendar } from "./newEvent.ts";
import { saveEventForm } from "./saveEventForm.ts";
import type { EventFormView } from "./useEventForm.ts";
import type { usePlanFailure } from "./usePlanFailure.ts";

type PlanStep = "adding" | "deleting";

const toDraft = (form: EventForm): EventFormTarget => ({
  kind: "new",
  times: form.times,
  accountId: form.accountId,
  filled: form,
});

const readReason = (err: unknown) =>
  err instanceof Error ? err.message : "The calendar did not answer";

/** Remembers which event was just added, until the message is known to be kept with it. */
function useAddedId(keptId: string | undefined) {
  const [addedId, setAddedId] = useState<string>();
  if (keptId !== undefined && addedId !== undefined) setAddedId(undefined);
  return { eventId: keptId ?? addedId, setAddedId };
}

/**
 * Adds the plan in a message to the calendar and takes it out again. What was filled in is kept
 * until it is added, so nothing has to be typed twice.
 */
export function usePlanSteps(options: {
  readonly reload: () => Promise<void>;
  readonly app: EventFormApp;
  readonly problem: ReturnType<typeof usePlanFailure>;
  /** The event the message is known to be kept with. */
  readonly keptId: string | undefined;
}) {
  const { reload, app } = options;
  const { clear, fail } = options.problem;
  const [step, setStep] = useState<PlanStep>();
  const [draft, setDraft] = useState<EventFormTarget>();
  const { eventId, setAddedId } = useAddedId(options.keptId);
  const [sendId, setSendId] = useState(() => crypto.randomUUID());

  const finish = async (accountId: string) => {
    rememberCalendar(accountId);
    app.onShowCalendar(accountId);
    await reload();
    setDraft(undefined);
    setSendId(crypto.randomUUID());
    clear();
  };
  const add = async (form: EventForm, view: EventFormView): Promise<void> => {
    setStep("adding");
    setDraft(toDraft(form));
    clear();
    const isSaved = await saveEventForm(form, {
      event: undefined,
      isNew: true,
      sendId,
      isMeeting: view.isMeeting,
      mailAccountId: view.inviter.mail?.mailAccountId,
      withCall: view.withCall,
      useUtc: app.context.useUtc,
      onSavedEventId: setAddedId,
      onFailed: (reason) => fail(`Not added. ${reason}`, () => void add(form, view)),
    });
    if (isSaved) await finish(form.accountId);
    setStep(undefined);
  };
  const remove = async (latestId: Promise<string>): Promise<void> => {
    setStep("deleting");
    clear();
    try {
      await callDaemonRpc("calendar.deleteEvent", { eventId: await latestId });
      setAddedId(undefined);
      await reload();
    } catch (err) {
      fail(`Not deleted. ${readReason(err)}`, () => void remove(latestId));
    }
    setStep(undefined);
  };
  const openLarge = (form: EventForm) => {
    const target = toDraft(form);
    setDraft(target);
    app.onOpenLarge(target, (saved) => {
      setAddedId(saved.eventId);
      void finish(saved.accountId);
    });
  };
  return { step, draft, eventId, add, remove, openLarge };
}
