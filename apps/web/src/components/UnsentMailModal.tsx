import { toast } from "@ui-sdk/react/toast";
import { X } from "lucide-react";

import { LOOKING_FOR_ANSWERS, SEND_LABELS } from "../lib/heldMailActions.ts";
import { type UnsentMail, useUnsentMail } from "../lib/unsentMail.ts";
import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { OverlayShell } from "./ui/overlay-shell.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast("Copied");
  } catch {
    toast("Could not copy the text");
  }
}

function UnsentButtons({ ws, mail }: { readonly ws: Workspace; readonly mail: UnsentMail }) {
  const { held } = mail;
  if (held?.state === "waiting") {
    return (
      <>
        <ActionButton
          tone="secondary"
          size="sm"
          onClick={() =>
            void ws.cancelOutboxItem({ outboxId: held.id, inboxId: held.inboxId, isInView: false })
          }
        >
          Cancel
        </ActionButton>
        {held.reason === LOOKING_FOR_ANSWERS && (
          <ActionButton
            tone="secondary"
            size="sm"
            onClick={() =>
              void ws.sendHeldMail({ outboxId: held.id, inboxId: held.inboxId, isInView: false })
            }
          >
            Send anyway
          </ActionButton>
        )}
      </>
    );
  }
  return (
    <>
      <ActionButton tone="ghost" size="sm" onClick={() => void ws.discardUnsentMail(mail)}>
        Discard
      </ActionButton>
      {mail.canEdit && (
        <ActionButton tone="secondary" size="sm" onClick={() => void ws.editUnsentMail(mail)}>
          Edit
        </ActionButton>
      )}
      {!mail.canEdit && held === undefined && (
        <ActionButton tone="secondary" size="sm" onClick={() => void copyText(mail.preview)}>
          Copy text
        </ActionButton>
      )}
      {held !== undefined && (
        <ActionButton
          tone="secondary"
          size="sm"
          disabled={ws.snapshot?.allowSend !== true}
          onClick={() =>
            void ws.sendHeldMail({ outboxId: held.id, inboxId: held.inboxId, isInView: false })
          }
        >
          {SEND_LABELS[held.state]}
        </ActionButton>
      )}
    </>
  );
}

function UnsentRow({ ws, mail }: { readonly ws: Workspace; readonly mail: UnsentMail }) {
  return (
    <li className="border-b border-hairline px-5 py-3 last:border-b-0">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13.5px] font-medium text-ink">{mail.title}</div>
          <div className="truncate text-[12px] text-ink-muted" title={mail.recipients}>
            {mail.recipients || "No recipient yet"}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <UnsentButtons ws={ws} mail={mail} />
        </div>
      </div>
      {mail.preview.length > 0 && (
        <p className="mt-1.5 line-clamp-2 text-[13px] text-ink-secondary select-text">
          {mail.preview}
        </p>
      )}
      <p className={`mt-1 text-[12px] ${mail.isProblem ? "text-danger" : "text-ink-muted"}`}>
        {mail.status}
      </p>
    </li>
  );
}

/** Lists every mail that has not gone out, with what is wrong and what can be done about it. */
export function UnsentMailModal({ ws }: { readonly ws: Workspace }) {
  const unsent = useUnsentMail(ws);
  const close = () => ws.setActiveModal(null);
  const isSendingOff = ws.snapshot?.allowSend !== true;
  const hasHeldMail = unsent.some((mail) => mail.held !== undefined);
  return (
    <OverlayShell onClose={close} title="Unsent" widthClass="w-[640px]">
      <header className="flex h-[44px] shrink-0 items-center justify-between border-b border-hairline px-5">
        <span className="text-[13.5px] font-semibold text-ink">Unsent</span>
        <button
          type="button"
          aria-label="Close"
          onClick={close}
          className="airdust-press -mr-1 inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] text-[var(--toolbar-icon)] outline-none hover:bg-surface-selected hover:text-ink focus-visible:outline-none"
        >
          <X size={15} strokeWidth={2} />
        </button>
      </header>
      {isSendingOff && hasHeldMail && ws.daemonMode === "live" && (
        <div className="flex items-center justify-between gap-3 border-b border-hairline bg-surface-subtle px-5 py-2 text-[12.5px] text-ink-secondary">
          <span>Sending is off.</span>
          <ActionButton
            tone="secondary"
            size="sm"
            onClick={() => void ws.setSafetyMode({ allowSend: true })}
          >
            Turn on…
          </ActionButton>
        </div>
      )}
      {unsent.length === 0 ? (
        <p className="px-5 py-8 text-center text-[13px] text-ink-muted">
          No unfinished or held mail.
        </p>
      ) : (
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {unsent.map((mail) => (
            <UnsentRow key={mail.id} ws={ws} mail={mail} />
          ))}
        </ul>
      )}
    </OverlayShell>
  );
}
