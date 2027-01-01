import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, expect, it, vi } from "vite-plus/test";

import { ChatMessagesTimeline } from "./modules/chat/conversation/ChatMessagesTimeline.tsx";
import { ChatPersonContext } from "./modules/chat/people/chatPersonContext.ts";
import { InboxFeedList } from "./modules/inbox/list/InboxFeedList.tsx";
import type { ChatEntry, InboxItem } from "./workspace/workspaceTypes.ts";

const doNothing = () => undefined;
/** Room for a small addition. */
const ALLOWED_RISE = 1.1;
const START_MS = Date.UTC(2026, 0, 5, 9);

const MESSAGES = Array.from({ length: 60 }, (_, index): ChatEntry => {
  const person = index % 5;
  const body = `Shall we plan part ${String(index)} today?`;
  return {
    id: `message${String(index)}`,
    channelId: "chat1",
    author: `Person ${String(person)}`,
    authorId: `person${String(person)}`,
    isSelf: person === 0,
    initials: "P",
    tint: "a",
    time: "09:00",
    createdAt: START_MS + index * 60_000,
    dayLabel: "Today",
    compact: index % 2 === 1,
    body,
    blocks: [{ kind: "text", spans: [{ text: body }] }],
    highlighted: false,
    replyCount: 0,
    replierAvatars: [],
    reactions: [],
    attachments: [],
    links: [],
  };
});

const INBOX = Array.from({ length: 300 }, (_, index): InboxItem => ({
  id: `item${String(index)}`,
  kind: "mail",
  source: "mail",
  accountId: "account1",
  account: "Work",
  group: "Today",
  sender: `Person ${String(index)}`,
  title: "Plan",
  snippet: "Shall we plan it today?",
  time: "09:00",
  arrivedAt: START_MS - index * 60_000,
  unread: index % 2 === 0,
  flagged: false,
  rev: 1,
}));

vi.mock("react", async (loadReact) => ({
  ...(await loadReact<object>()),
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));

/** Counts what React builds before the first picture, so nothing that a later effect adds. */
function describeRise(limit: number, view: ReactNode): string {
  const parts = renderToStaticMarkup(view).match(/<[a-z]/g)?.length ?? 0;
  if (parts <= limit * ALLOWED_RISE) return "";
  return `The window builds ${String(parts)} parts of the page at once here, ${String(limit)} before. Build less at first, or raise the limit when it is worth it.`;
}

beforeAll(() => {
  vi.stubGlobal("document", { hasFocus: () => true, addEventListener: doNothing });
  vi.stubGlobal("window", { innerHeight: 900, addEventListener: doNothing });
  return () => vi.unstubAllGlobals();
});

it("builds no more than the limit to open a chat of 60 messages", () => {
  const rise = describeRise(
    903,
    <ChatPersonContext value={{ channelId: "chat1", revision: 1, onOpenChat: doNothing }}>
      <ChatMessagesTimeline
        channelId="chat1"
        revision={1}
        isLoaded
        loading={{
          visitId: "chat1",
          hasFailed: false,
          hasThreadFailed: false,
          isTrying: false,
          tryAgain: doNothing,
        }}
        isOpened
        isCovered={false}
        messages={MESSAGES}
        self={{ id: "", name: "You", initials: "YO", tint: "e" }}
        askedAtMs={0}
        readUpToMs={undefined}
        lastLooked={undefined}
        hasOlderMessages={false}
        onLoadOlder={() => Promise.resolve()}
        focusedMessage={null}
        actions={{
          onOpenThread: doNothing,
          onToggleReaction: doNothing,
          onOpenChannel: doNothing,
          allowSend: true,
        }}
      />
    </ChatPersonContext>,
  );
  expect(rise).toBe("");
});

it("builds no more than the limit to show an inbox of 300 rows", () => {
  const rise = describeRise(
    637,
    <InboxFeedList
      noticeById={new Map()}
      items={INBOX}
      selectedId={null}
      rsvpById={{}}
      hoverController={{ close: doNothing } as never}
      lines="two"
      onPointAt={doNothing}
      onSelectItem={doNothing}
      onClickSelected={doNothing}
      onOpenContextMenu={doNothing}
    />,
  );
  expect(rise).toBe("");
});
