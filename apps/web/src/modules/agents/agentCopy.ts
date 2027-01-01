// @effect-diagnostics globalTimers:off
import { useEffect, useSyncExternalStore } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { AgentCopyView, AgentCopyWay } from "@airdust/contracts";

import { isLoadedMessage } from "../chat/messages/sendingMessages.ts";
import { flushOpenNote } from "../notes/noteSaver.ts";

const SHOWN_FOR_MS = 1_800;
const OPEN_ON_TOP = 'dialog[open]:not(.airdust-side-drawer), [role="dialog"], [role="menu"]';

interface CopyNote {
  readonly id: string;
  readonly label: string;
  readonly hasFailed: boolean;
}

let shownNote: CopyNote | undefined;
let noteTimer: ReturnType<typeof setTimeout> | undefined;
let lastCopy = 0;
const listeners = new Set<() => void>();

function showNote(note: CopyNote | undefined): void {
  clearTimeout(noteTimer);
  shownNote = note;
  for (const listener of listeners) listener();
  if (note !== undefined) noteTimer = setTimeout(() => showNote(undefined), SHOWN_FOR_MS);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function describeCopy({ way, messageCount }: AgentCopyView): string {
  if (way === "reference") return "Copied reference";
  if (messageCount === 0) return "Copied";
  return `Copied with ${String(messageCount)} ${messageCount === 1 ? "message" : "messages"}`;
}

/** The messages that text is selected in, without those that are still being sent. */
function listSelectedIds(): ReadonlyArray<string> {
  const selection = window.getSelection();
  if (selection === null || selection.isCollapsed) return [];
  const selected = [...document.querySelectorAll<HTMLElement>("[data-chat-message]:not([hidden])")]
    .filter((row) => selection.containsNode(row, true))
    .map((row) => row.dataset["chatMessage"] ?? "")
    .filter((id) => isLoadedMessage({ id }));
  return [...new Set(selected)];
}

/**
 * Copies something for an assistant: a reference where one may read it here, and otherwise all of
 * it with what was said around it. How that went shows where it was asked for.
 */
export async function copyForAgent(id: string, way?: AgentCopyWay): Promise<void> {
  const selectedIds = listSelectedIds();
  const ids = selectedIds.includes(id) ? selectedIds : [id];
  lastCopy += 1;
  const thisCopy = lastCopy;
  try {
    if (!(await flushOpenNote(id))) throw new Error("The note is not saved yet");
    const params = { ids, way };
    const copied = await callDaemonRpc<AgentCopyView>("agents.copyText", params);
    if (thisCopy !== lastCopy) return;
    await navigator.clipboard.writeText(copied.text);
    showNote({ id, label: describeCopy(copied), hasFailed: false });
  } catch {
    if (thisCopy !== lastCopy) return;
    showNote({ id, label: "Could not copy", hasFailed: true });
  }
}

/** What to say for a moment after something was copied for an assistant. */
export function useAgentCopyNote(id: string): CopyNote | undefined {
  return useSyncExternalStore(subscribe, () => (shownNote?.id === id ? shownNote : undefined));
}

/** Reads what an element stands for, unless that is a message that is not sent yet. */
function readCopyId(element: HTMLElement | null | undefined): string | undefined {
  const { agentCopy, chatMessage, inboxId } = element?.dataset ?? {};
  const sentMessage = isLoadedMessage({ id: chatMessage ?? "" }) ? chatMessage : undefined;
  return agentCopy ?? sentMessage ?? inboxId;
}

/**
 * What the pointer is on, or else what is selected, has the focus or is open. A button for this
 * that was reached with the keyboard goes first.
 */
function findPointedId(): string | undefined {
  const pointed = document.querySelectorAll<HTMLElement>(
    "[data-chat-message]:hover, [data-inbox-id]:hover",
  );
  const focused = document.activeElement?.closest<HTMLElement>(
    "[data-agent-copy], [data-chat-message], [data-inbox-id]",
  );
  const opened = document.querySelectorAll<HTMLElement>("header [data-agent-copy]");
  const pointedAt = [...pointed].at(-1);
  const reachable = [...opened].filter((button) => button.closest("[inert]") === null);
  const chosen =
    readCopyId(document.querySelector<HTMLElement>("[data-agent-copy]:focus-visible")) ??
    readCopyId(pointedAt) ??
    listSelectedIds().at(-1);
  if (chosen !== undefined || pointedAt !== undefined) return chosen;
  return readCopyId(focused) ?? readCopyId(reachable.at(-1));
}

/** Copies for an assistant with Command Shift C. With Option too it copies everything as text. */
export function useAgentCopyKeys(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const hasCommand = event.metaKey || event.ctrlKey;
      if (event.code !== "KeyC" || !hasCommand || !event.shiftKey || event.repeat) return;
      if (document.querySelector(OPEN_ON_TOP) !== null) return;
      const id = findPointedId();
      if (id === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      void copyForAgent(id, event.altKey ? "context" : undefined);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);
}
