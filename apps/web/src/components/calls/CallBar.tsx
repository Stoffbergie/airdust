import { openCallLobby } from "../../lib/callLobby.ts";
import { isRinging, type LiveCall } from "../../lib/calls/callState.ts";
import { CallButtons } from "./CallButtons.tsx";
import { CallTime } from "./CallTime.tsx";

/** The call that goes on while something else is on screen. Its name goes back to it. */
export function CallBar({ call }: { readonly call: LiveCall }) {
  const { lobby, status, joinedAtMs } = call;
  return (
    <section
      aria-label="Call"
      className="airdust-pop fixed bottom-[calc(var(--notices-height,0px)+12px)] left-3 z-50 flex w-[188px] flex-col gap-2 p-2 [-webkit-app-region:no-drag]"
    >
      <button
        type="button"
        aria-label={`Back to ${lobby.title}`}
        onClick={() => openCallLobby(lobby)}
        className="airdust-press flex min-w-0 cursor-pointer flex-col items-start rounded-[8px] px-2 py-1 text-left hover:bg-soft"
      >
        <span className="w-full truncate text-[13.5px] font-semibold text-ink">{lobby.title}</span>
        {status === "joined" && joinedAtMs !== undefined && <CallTime sinceMs={joinedAtMs} />}
        {status === "waiting" && (
          <span className="text-[13px] text-ink-muted">Waiting to be let in</span>
        )}
        {status === "reconnecting" && (
          <span className="text-[13px] text-ink-muted">Reconnecting…</span>
        )}
        {status === "joining" && (
          <span className="text-[13px] text-ink-muted">
            {isRinging(call) ? "Calling…" : "Joining…"}
          </span>
        )}
        {status === "failed" && <span className="text-[13px] text-danger">Not connected</span>}
      </button>
      {status !== "failed" && (
        <div className="flex gap-1.5">
          <CallButtons call={call} isSmall />
        </div>
      )}
    </section>
  );
}
