import { useRef } from "react";

import type { WhatsAppSetupView } from "@airdust/contracts";

import { ActionButton } from "../../../ui/controls/action-button.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import { isDesktopHost, relaunchDesktopApp } from "../../../window/desktopHost.ts";
import {
  findNextStep,
  isStepDone,
  needsDiskAccess,
  openForStep,
  WHATSAPP_SETUP_STEPS,
  type WhatsAppSetupStep,
} from "./whatsappSetup.ts";

interface StepWords {
  readonly name: string;
  readonly detail: string;
  readonly action: string;
  readonly waiting: string;
  /** Where to tap on the phone. */
  readonly path?: ReadonlyArray<string>;
}

const WORDS: Readonly<Record<WhatsAppSetupStep, StepWords>> = {
  install: {
    name: "Get WhatsApp",
    detail: "Airdust works through the official app. It is free in the App Store.",
    action: "Open the App Store",
    waiting: "Waiting for WhatsApp",
  },
  link: {
    name: "Link your phone",
    detail: "Scan the code in WhatsApp with your phone, the way you link any computer.",
    action: "Show the code",
    waiting: "Waiting for your phone",
    path: ["Settings", "Linked devices", "Link a device"],
  },
  allow: {
    name: "Allow access",
    detail: "Turn on Airdust under Accessibility. That is how it sends what you write.",
    action: "Open System Settings",
    waiting: "Waiting for the switch",
  },
};
const DISK_ACCESS: StepWords = {
  name: WORDS.link.name,
  detail: "Turn on Airdust under Full Disk Access first, so that it can see WhatsApp.",
  action: "Open System Settings",
  waiting: WORDS.allow.waiting,
};

function StepMark({ place, isDone }: { readonly place: number; readonly isDone: boolean }) {
  const tone = isDone ? "bg-accent text-accent-fg" : "bg-soft text-ink-secondary";
  return (
    <span
      aria-hidden="true"
      className={`mt-px grid size-5 shrink-0 place-items-center rounded-full text-[11.5px] font-bold ${tone}`}
    >
      {isDone ? <Icon name="check" size="tiny" /> : place}
    </span>
  );
}

/** What to do for the step whose turn it is, and that Airdust sees by itself when it is done. */
function StepHelp({
  words,
  isReopenNeeded,
}: {
  readonly words: StepWords;
  /** MacOS gives some access only to an app that starts again. */
  readonly isReopenNeeded: boolean;
}) {
  return (
    <>
      <p className="mt-0.5 text-[13px] leading-[18px] text-ink-muted">{words.detail}</p>
      {words.path !== undefined && (
        <ol aria-label="On your phone" className="mt-2.5 flex flex-wrap gap-1.5">
          {words.path.map((place) => (
            <li key={place} className="rounded-[9px] bg-soft px-2.5 py-1 text-[13px] font-medium">
              {place}
            </li>
          ))}
        </ol>
      )}
      <p role="status" className="mt-2.5 flex items-center gap-2 text-[13px] text-ink-muted">
        <span
          aria-hidden="true"
          className="size-[7px] animate-pulse rounded-full bg-current motion-reduce:animate-none"
        />
        {words.waiting}
      </p>
      {isReopenNeeded && isDesktopHost() && (
        <ActionButton
          tone="soft"
          size="sm"
          className="mt-2.5"
          onClick={() => void relaunchDesktopApp()}
        >
          Quit &amp; Reopen
        </ActionButton>
      )}
    </>
  );
}

/** The steps that set WhatsApp up, with the next one open. Each is ticked off once it is done. */
export function WhatsAppSetupSteps({ view }: { readonly view: WhatsAppSetupView }) {
  const next = findNextStep(view);
  const wasPressedRef = useRef(false);
  const focusAfterPress = (button: HTMLButtonElement | null) => {
    if (!wasPressedRef.current || document.activeElement !== document.body) return;
    wasPressedRef.current = button === null;
    button?.focus();
  };
  const open = (step: WhatsAppSetupStep) => {
    wasPressedRef.current = true;
    void openForStep(step, view);
  };
  return (
    <ol>
      {WHATSAPP_SETUP_STEPS.map((step, index) => {
        const isNext = step === next;
        const isDone = isStepDone(step, view);
        const isReopenNeeded = needsDiskAccess(step, view);
        const words = isReopenNeeded ? DISK_ACCESS : WORDS[step];
        return (
          <li
            key={step}
            aria-current={isNext ? "step" : undefined}
            className="flex flex-wrap items-start gap-3 border-b border-hairline px-4 py-3.5 text-[14.5px] leading-5 last:border-b-0"
          >
            <StepMark place={index + 1} isDone={isDone} />
            <div className="min-w-0 flex-[1_1_180px]">
              <span className={`font-medium ${isNext || isDone ? "text-ink" : "text-ink-muted"}`}>
                {words.name}
              </span>
              {isNext && <StepHelp words={words} isReopenNeeded={isReopenNeeded} />}
            </div>
            {isNext && (
              <ActionButton ref={focusAfterPress} onClick={() => open(step)}>
                {words.action}
              </ActionButton>
            )}
            {isDone && <span className="text-[13px] text-ink-muted">Done</span>}
          </li>
        );
      })}
    </ol>
  );
}
