import type { ChatTextSpan } from "@airdust/contracts";

import { splitChatTable } from "../lib/chatTable.ts";
import { ChatText } from "./ChatText.tsx";

/** A table in a message. One that is wider than the conversation scrolls on its own. */
export function ChatTable(props: {
  readonly spans: ReadonlyArray<ChatTextSpan>;
  /** The first row names the columns. */
  readonly hasHeader?: boolean | undefined;
  readonly onOpenChannel: (channelId: string) => void;
}) {
  const rows = splitChatTable(props.spans);
  const columns = Array.from({ length: Math.max(...rows.map((cells) => cells.length)) });
  return (
    <div className="max-w-full overflow-x-auto [overflow-wrap:break-word]">
      <table className="text-[13.5px] leading-5 tabular-nums">
        <tbody>
          {rows.map((cells, row) => (
            <tr key={`row-${String(row)}`} className="border-b border-hairline last:border-b-0">
              {columns.map((_, column) => {
                const Cell = props.hasHeader === true && row === 0 ? "th" : "td";
                return (
                  <Cell
                    key={`cell-${String(column)}`}
                    scope={Cell === "th" ? "col" : undefined}
                    className="min-w-14 py-1.5 pr-6 text-left align-top font-normal last:pr-0"
                  >
                    <div className="w-max max-w-[240px]">
                      <ChatText spans={cells[column] ?? []} onOpenChannel={props.onOpenChannel} />
                    </div>
                  </Cell>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
