import type { Conversation, EngineStatus, Message } from "@teamdust/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { useCallback, useEffect, useState } from "react";

import { TeamdustClient } from "./rpc/client.ts";
import { runTeamdust } from "./rpc/runtime.ts";

function fetchWorkspace() {
  return runTeamdust(
    Effect.gen(function* () {
      const rpc = yield* TeamdustClient;
      const engine = yield* rpc["engine.getStatus"]();
      const items = yield* rpc["conversations.list"]({});
      return { engine, items };
    }),
  );
}

export function App() {
  const [status, setStatus] = useState<EngineStatus | null>(null);
  const [conversations, setConversations] = useState<ReadonlyArray<Conversation>>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ReadonlyArray<Message>>([]);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  const applyWorkspaceResult = useCallback((result: Awaited<ReturnType<typeof fetchWorkspace>>) => {
    if (Exit.isFailure(result)) {
      setError(String(result.cause));
      return;
    }
    setError(null);
    setStatus(result.value.engine);
    setConversations(result.value.items);
    setSelectedId((prev) => prev ?? result.value.items[0]?.id ?? null);
  }, []);

  const loadWorkspace = useCallback(async () => {
    applyWorkspaceResult(await fetchWorkspace());
  }, [applyWorkspaceResult]);

  useEffect(() => {
    let cancelled = false;
    void fetchWorkspace().then((result) => {
      if (!cancelled) applyWorkspaceResult(result);
    });
    return () => {
      cancelled = true;
    };
  }, [applyWorkspaceResult]);

  useEffect(() => {
    if (selectedId === null) return;
    let cancelled = false;
    void runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        return yield* rpc["messages.list"]({ conversationId: selectedId });
      }),
    ).then((result) => {
      if (cancelled || Exit.isFailure(result)) return;
      setMessages(result.value);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  const handleSend = async (event: React.FormEvent) => {
    event.preventDefault();
    const content = draft.trim();
    if (selectedId === null || content.length === 0) return;
    setDraft("");
    const result = await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        yield* rpc["messages.send"]({ conversationId: selectedId, content });
        return yield* rpc["messages.list"]({ conversationId: selectedId });
      }),
    );
    if (Exit.isSuccess(result)) {
      setMessages(result.value);
      void loadWorkspace();
    }
  };

  if (error !== null) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-sm text-[var(--td-text-muted)]">
        {error}
      </div>
    );
  }

  const activeConversation = conversations.find((c) => c.id === selectedId) ?? null;

  return (
    <div className="flex h-full w-full overflow-hidden">
      <aside className="flex w-72 shrink-0 flex-col border-r border-[var(--td-border)] bg-[var(--td-surface)]">
        <div className="flex items-center justify-between border-b border-[var(--td-border)] px-4 py-3">
          <span className="text-sm font-semibold tracking-tight">Teamdust</span>
          <span className="text-xs text-[var(--td-text-muted)]">
            {status?.mode ?? "connecting"}
          </span>
        </div>
        <div className="flex-1 overflow-y-auto p-2">
          {conversations.map((conv) => (
            <button
              key={conv.id}
              type="button"
              onClick={() => setSelectedId(conv.id)}
              className={`mb-1 flex w-full flex-col rounded-lg px-3 py-2 text-left transition-colors ${
                conv.id === selectedId
                  ? "bg-[var(--td-surface-hover)] text-[var(--td-text)]"
                  : "text-[var(--td-text-muted)] hover:bg-[var(--td-surface-hover)]"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-sm font-medium text-[var(--td-text)]">
                  {conv.kind === "channel" ? `# ${conv.title}` : conv.title}
                </span>
                {conv.unreadCount > 0 ? (
                  <span className="rounded-full bg-[var(--td-accent)] px-1.5 py-0.5 text-[10px] font-semibold text-white">
                    {conv.unreadCount}
                  </span>
                ) : null}
              </div>
              <span className="truncate text-xs text-[var(--td-text-muted)]">
                {conv.lastMessageText}
              </span>
            </button>
          ))}
        </div>
      </aside>

      <main className="flex flex-1 flex-col bg-[var(--td-canvas)]">
        <header className="flex items-center justify-between border-b border-[var(--td-border)] px-6 py-3">
          <h1 className="text-sm font-semibold">
            {activeConversation ? activeConversation.title : "Select a conversation"}
          </h1>
          <span className="text-xs text-[var(--td-text-muted)]">
            {activeConversation?.kind ?? ""}
          </span>
        </header>

        <div className="flex-1 space-y-3 overflow-y-auto px-6 py-4">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className="rounded-lg border border-[var(--td-border)] bg-[var(--td-surface)] px-4 py-3"
            >
              <div className="mb-1 flex items-center justify-between text-xs text-[var(--td-text-muted)]">
                <span className="font-medium text-[var(--td-text)]">{msg.fromDisplayName}</span>
                <span>{msg.editedAt ? "edited" : ""}</span>
              </div>
              <p className="whitespace-pre-wrap text-sm">{msg.plainText}</p>
            </div>
          ))}
        </div>

        <form
          onSubmit={(event) => void handleSend(event)}
          className="border-t border-[var(--td-border)] p-4"
        >
          <div className="flex gap-2">
            <input
              type="text"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="Write a message..."
              className="flex-1 rounded-lg border border-[var(--td-border)] bg-[var(--td-surface)] px-3 py-2 text-sm text-[var(--td-text)] outline-none focus:border-[var(--td-accent)]"
            />
            <button
              type="submit"
              className="rounded-lg bg-[var(--td-accent)] px-4 py-2 text-sm font-medium text-white"
            >
              Send
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
