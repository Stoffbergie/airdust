import type { ChatBodyBlock } from "@airdust/contracts";

import { ChatQuote } from "../messages/ChatQuote.tsx";
import { ChatText } from "../messages/ChatText.tsx";
import { nameBlocks } from "../messages/chatTextParts.ts";
import { CodeBlock } from "../messages/CodeBlock.tsx";

/** What a conversation is for, with the links, names and emoji a message has. */
export function ChatTopic(props: {
  readonly blocks: ReadonlyArray<ChatBodyBlock>;
  readonly onOpenChat: (chatId: string) => void;
}) {
  const { blocks, onOpenChat } = props;
  const names = nameBlocks(blocks);
  if (blocks.length === 0) return null;
  return (
    <div className="flex flex-col gap-1 text-[14.5px] leading-[22px] wrap-anywhere text-ink">
      {blocks.map(({ kind, spans, language }, index) => {
        const key = names[index];
        if (kind === "code") {
          const code = spans.map(({ text }) => text).join("");
          return <CodeBlock key={key} code={code} language={language} />;
        }
        const words = <ChatText spans={spans} onOpenChannel={onOpenChat} />;
        return kind === "quote" ? (
          <ChatQuote key={key}>{words}</ChatQuote>
        ) : (
          <div key={key}>{words}</div>
        );
      })}
    </div>
  );
}
