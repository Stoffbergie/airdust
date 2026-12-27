import { Plus, X } from "lucide-react";
import { type KeyboardEvent, useSyncExternalStore } from "react";

import type { ReminderStepActions } from "../lib/reminderTools.ts";
import { useAskedValues } from "../lib/useAskedValues.ts";
import type { ReminderSummaryView } from "../lib/workspaceTypes.ts";
import { ReminderTick } from "./ReminderTick.tsx";

interface FailedStep {
  readonly id: number;
  readonly title: string;
  readonly isRetrying: boolean;
}

interface StepDraft {
  readonly title: string;
  readonly failed: ReadonlyArray<FailedStep>;
}

const MAX_STEP_DRAFTS = 50;
const EMPTY_STEP_DRAFT: StepDraft = { title: "", failed: [] };
const stepDrafts = new Map<string, StepDraft>();
const stepDraftListeners = new Set<() => void>();
let nextFailedStepId = 0;

function subscribeStepDrafts(listener: () => void): () => void {
  stepDraftListeners.add(listener);
  return () => {
    stepDraftListeners.delete(listener);
  };
}

function notifyStepDrafts(): void {
  for (const listener of stepDraftListeners) listener();
}

function readStepDraft(reminderId: string): StepDraft {
  return stepDrafts.get(reminderId) ?? EMPTY_STEP_DRAFT;
}

function writeStepDraft(reminderId: string, draft: StepDraft): void {
  stepDrafts.delete(reminderId);
  if (draft.title.length > 0 || draft.failed.length > 0) {
    stepDrafts.set(reminderId, draft);
    if (stepDrafts.size > MAX_STEP_DRAFTS) {
      const oldest = stepDrafts.keys().next().value;
      if (oldest !== undefined) stepDrafts.delete(oldest);
    }
  }
  notifyStepDrafts();
}

function FailedStepRow(props: {
  readonly step: FailedStep;
  readonly onRetry: () => void;
  readonly onDismiss: () => void;
}) {
  const { step } = props;
  return (
    <div className="flex items-center gap-2 py-[5px] text-[14px] leading-[20px]">
      <span className="min-w-0 flex-1 truncate [overflow-wrap:anywhere] text-danger">
        {step.title}
      </span>
      <button
        type="button"
        disabled={step.isRetrying}
        onClick={props.onRetry}
        className="shrink-0 cursor-pointer rounded-[6px] px-2 py-0.5 text-[12.5px] font-medium text-ink hover:bg-surface-selected disabled:cursor-default disabled:opacity-45"
      >
        Try again
      </button>
      <button
        type="button"
        aria-label={`Dismiss ${step.title}`}
        onClick={props.onDismiss}
        className="inline-flex h-[22px] w-[22px] shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-ink-muted hover:bg-surface-selected hover:text-ink"
      >
        <X size={13} strokeWidth={2} aria-hidden="true" />
      </button>
    </div>
  );
}

function NewStep({
  reminderId,
  onAdd,
}: {
  readonly reminderId: string;
  readonly onAdd: (title: string) => Promise<boolean>;
}) {
  const draft = useSyncExternalStore(subscribeStepDrafts, () => readStepDraft(reminderId));
  const changeDraft = (updater: (current: StepDraft) => StepDraft) => {
    writeStepDraft(reminderId, updater(readStepDraft(reminderId)));
  };
  const updateTitle = (title: string) => changeDraft((current) => ({ ...current, title }));
  const add = async () => {
    const submitted = draft.title;
    updateTitle("");
    if (await onAdd(submitted)) return;
    changeDraft((current) => {
      if (current.title.length === 0) return { ...current, title: submitted };
      nextFailedStepId += 1;
      const item: FailedStep = { id: nextFailedStepId, title: submitted, isRetrying: false };
      return { ...current, failed: [...current.failed, item] };
    });
  };
  const retry = async (item: FailedStep) => {
    changeDraft((current) => ({
      ...current,
      failed: current.failed.map((row) =>
        row.id === item.id ? { ...row, isRetrying: true } : row,
      ),
    }));
    const isAdded = await onAdd(item.title);
    changeDraft((current) => ({
      ...current,
      failed: isAdded
        ? current.failed.filter((row) => row.id !== item.id)
        : current.failed.map((row) => (row.id === item.id ? { ...row, isRetrying: false } : row)),
    }));
  };
  const handleKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && draft.title.trim().length > 0) {
      event.preventDefault();
      void add();
    }
    if (event.key === "Escape") {
      event.preventDefault();
      updateTitle("");
      event.currentTarget.blur();
    }
  };
  return (
    <>
      {draft.failed.map((step) => (
        <FailedStepRow
          key={step.id}
          step={step}
          onRetry={() => void retry(step)}
          onDismiss={() =>
            changeDraft((current) => ({
              ...current,
              failed: current.failed.filter((row) => row.id !== step.id),
            }))
          }
        />
      ))}
      <div className="flex items-center gap-3 py-[5px] text-ink-muted">
        <Plus size={18} strokeWidth={1.7} aria-hidden="true" className="shrink-0" />
        <input
          value={draft.title}
          maxLength={500}
          aria-label="Add a step"
          placeholder="Add a step"
          onChange={(event) => updateTitle(event.target.value)}
          onKeyDown={handleKey}
          className="min-w-0 flex-1 rounded-[4px] bg-transparent text-[15px] leading-[22px] text-ink placeholder:text-ink-muted focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)]"
        />
      </div>
    </>
  );
}

/** The small steps of a reminder. They all count as done once the reminder is. */
export function ReminderSteps({
  reminder,
  actions,
}: {
  readonly reminder: ReminderSummaryView;
  readonly actions: ReminderStepActions;
}) {
  const { asked, ask } = useAskedValues<{ readonly isDone: boolean }>();
  const tick = async (stepId: string, isDone: boolean) => {
    const giveWay = ask(stepId, { isDone });
    if (await actions.onTickStep(stepId, isDone)) await actions.whenCurrent();
    giveWay();
  };
  return (
    <div className="mt-[18px]">
      {reminder.steps.map((step) => {
        const isTicked = asked.get(step.id)?.value.isDone ?? step.isDone;
        const isDone = isTicked || reminder.completed;
        return (
          <div key={step.id} className="group flex items-start gap-3 py-[5px]">
            <ReminderTick
              label={step.title}
              isDone={isDone}
              isDisabled={reminder.completed}
              onChange={(next) => void tick(step.id, next)}
              className="mt-0.5"
            />
            <span
              className={`min-w-0 flex-1 text-[15px] leading-[22px] [overflow-wrap:anywhere] ${
                isDone ? "text-ink-muted" : "text-ink"
              }`}
            >
              {step.title}
            </span>
            <button
              type="button"
              aria-label={`Remove ${step.title}`}
              onClick={() => actions.onRemoveStep(step.id)}
              className="inline-flex h-[22px] w-[22px] shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-ink-muted opacity-0 group-hover:opacity-100 hover:bg-surface-selected hover:text-ink focus-visible:opacity-100"
            >
              <X size={13} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
        );
      })}
      <NewStep
        key={reminder.id}
        reminderId={reminder.id}
        onAdd={(title) => actions.onAddStep(reminder.id, title)}
      />
    </div>
  );
}
