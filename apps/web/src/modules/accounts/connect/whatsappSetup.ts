import { useEffect, useEffectEvent, useRef, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { WhatsAppSetupView } from "@airdust/contracts";

import { openDesktopSystemSettings } from "../../../window/desktopHost.ts";
import { showFailure } from "../../../window/notices.ts";
import { allowWhatsAppWindow } from "../../whatsapp/whatsappSending.ts";

const LOOK_AGAIN_MS = 1500;

let isCodeShown = false;

/** What the person does to have WhatsApp in Airdust, in this order. */
export const WHATSAPP_SETUP_STEPS = ["install", "link", "allow"] as const;
export type WhatsAppSetupStep = (typeof WHATSAPP_SETUP_STEPS)[number];

export function isStepDone(step: WhatsAppSetupStep, view: WhatsAppSetupView): boolean {
  return { install: view.isInstalled, link: view.isLinked, allow: view.mayUseWindow }[step];
}

/** The first thing that is still to be done, or nothing once all is there. */
export function findNextStep(view: WhatsAppSetupView): WhatsAppSetupStep | undefined {
  return WHATSAPP_SETUP_STEPS.find((step) => !isStepDone(step, view));
}

/** Whether Airdust has to be let in first, as it cannot see whether a phone is linked. */
export function needsDiskAccess(step: WhatsAppSetupStep, { mayRead }: WhatsAppSetupView): boolean {
  return step === "link" && !mayRead;
}

async function openStore(): Promise<void> {
  try {
    await callDaemonRpc("whatsapp.openInStore", {});
  } catch (error) {
    showFailure(error, "The App Store did not open");
  }
}

/** Opens WhatsApp, which shows the code to scan. This is the only time it comes in front. */
async function showCode(): Promise<void> {
  isCodeShown = true;
  try {
    await callDaemonRpc("whatsapp.setAppShown", { isShown: true });
  } catch (error) {
    showFailure(error, "WhatsApp did not open");
  }
}

/** Has macOS list Airdust under Accessibility, and opens that page for the person to turn it on. */
async function openAccessibility(): Promise<void> {
  if (!(await allowWhatsAppWindow())) await openDesktopSystemSettings("accessibility");
}

/** Opens what the person needs for a step. */
export async function openForStep(step: WhatsAppSetupStep, view: WhatsAppSetupView): Promise<void> {
  if (step === "install") await openStore();
  else if (step === "allow") await openAccessibility();
  else if (needsDiskAccess(step, view)) await openDesktopSystemSettings("full-disk-access");
  else await showCode();
}

/** Takes WhatsApp out of sight again after its code was shown. Where that fails it just stays. */
function putWhatsAppAway(): void {
  if (!isCodeShown) return;
  isCodeShown = false;
  callDaemonRpc("whatsapp.setAppShown", { isShown: false }).catch(() => undefined);
}

async function readSetup(): Promise<WhatsAppSetupView | undefined> {
  try {
    return await callDaemonRpc<WhatsAppSetupView>("whatsapp.readSetup", {});
  } catch {
    return undefined;
  }
}

/** Looks how far WhatsApp is set up, every moment for as long as something is missing. */
function useSetupView(): WhatsAppSetupView | undefined {
  const [view, setView] = useState<WhatsAppSetupView>();
  const isDone = view !== undefined && findNextStep(view) === undefined;
  useEffect(() => {
    if (isDone) return;
    let isOver = false;
    let isLooking = false;
    const look = async () => {
      if (isLooking) return;
      isLooking = true;
      const next = await readSetup();
      isLooking = false;
      if (!isOver && next !== undefined) setView(next);
    };
    void look();
    const timer = window.setInterval(() => void look(), LOOK_AGAIN_MS);
    return () => {
      isOver = true;
      window.clearInterval(timer);
    };
  }, [isDone]);
  return view;
}

/**
 * Follows the steps that set WhatsApp up, and tells once when the last one was done meanwhile.
 * Where the person asked to add it already, that is also told when nothing was missing.
 */
export function useWhatsAppSetup({
  onDone,
  isAsked = false,
}: {
  readonly onDone: () => void;
  readonly isAsked?: boolean;
}): {
  readonly view: WhatsAppSetupView | undefined;
  readonly isMissing: boolean;
} {
  const view = useSetupView();
  const isKnown = view !== undefined;
  const isMissing = isKnown && findNextStep(view) !== undefined;
  const isWantedRef = useRef(isAsked);
  const finish = useEffectEvent(onDone);
  useEffect(() => {
    if (!isKnown) return;
    if (isMissing) {
      isWantedRef.current = true;
      return;
    }
    putWhatsAppAway();
    if (!isWantedRef.current) return;
    isWantedRef.current = false;
    finish();
  }, [isKnown, isMissing]);
  return { view, isMissing };
}
