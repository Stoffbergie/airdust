import { CHAT_TEXT_EDGE } from "../lib/chatColumn.ts";

/** Line across a conversation where a day or the replies start. */
export function ChatDividerLine({ label }: { readonly label: string }) {
  return (
    <div
      className={`flex items-center gap-3 pt-6 text-[12px] leading-4 font-medium text-ink-muted ${CHAT_TEXT_EDGE}`}
    >
      <span>{label}</span>
      <span className="h-px flex-1 bg-hairline" />
    </div>
  );
}
