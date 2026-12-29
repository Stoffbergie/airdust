import { openChat } from "../lib/search/openSearchResult.ts";
import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { NewChatModal } from "./NewChatModal.tsx";
import { NewMessageWindow } from "./NewMessageWindow.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

/** The list to start a chat from. What was open stays open until a chat is picked. */
function NewChat({ ws }: { readonly ws: Workspace }) {
  if (ws.activeModal !== "new-chat") return null;
  return (
    <NewChatModal
      startWith={ws.newChatPerson}
      channels={ws.channels}
      directMessages={ws.directMessages}
      allowSend={ws.snapshot?.allowSend ?? false}
      onEnableSend={() => void ws.setSafetyMode({ allowSend: true })}
      onRefreshSnapshot={ws.refreshSnapshot}
      onSendChatMessage={ws.stageChatMessage}
      onOpened={(chatId) => {
        ws.setActiveModal(null);
        openChat(ws, chatId);
      }}
      onClose={() => ws.setActiveModal(null)}
    />
  );
}

function NewEmail({ ws }: { readonly ws: Workspace }) {
  const { newMessage } = ws;
  if (newMessage === undefined) return null;
  return (
    <NewMessageWindow
      key={newMessage.sessionId}
      daemonMode={ws.snapshot?.mode ?? "local-fixtures"}
      accounts={ws.accounts}
      accountId={newMessage.shownAccountId ?? null}
      openedEmail={newMessage.email}
      allowSend={ws.snapshot?.allowSend ?? false}
      revision={ws.revision}
      contacts={ws.contacts}
      onStageEmail={ws.stageNewMail}
      onEnableSend={
        ws.snapshot?.mode === "local-fixtures"
          ? undefined
          : () => void ws.setSafetyMode({ allowSend: true })
      }
      onOpenMail={(inboxId) => ws.navigateTo("inbox", inboxId)}
      onBindEmail={(email) => ws.bindNewMessageEmail(newMessage.sessionId, email)}
      onStartAnother={ws.openCompose}
      onClose={() => ws.closeNewMessage(newMessage)}
    />
  );
}

/** What a new email or a new chat is written in, over the app. */
export function NewMessages({ ws }: { readonly ws: Workspace }) {
  return (
    <>
      <NewEmail ws={ws} />
      <NewChat ws={ws} />
    </>
  );
}
