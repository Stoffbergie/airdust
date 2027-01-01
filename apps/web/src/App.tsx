import { EventFormProvider } from "./modules/calendar/eventForm/EventFormProvider.tsx";
import { MeetingsNowContext } from "./modules/calendar/meeting/meetingCall.ts";
import { CalendarSection } from "./modules/calendar/views/CalendarSection.tsx";
import { InboxSection } from "./modules/inbox/InboxSection.tsx";
import { NotesLibraryView } from "./modules/notes/list/NotesLibraryView.tsx";
import { OfflineSectionPane } from "./modules/outbox/OfflineSectionPane.tsx";
import { RemindersSection } from "./modules/reminders/RemindersSection.tsx";
import { AppOverlays } from "./window/AppOverlays.tsx";
import { isDesktopHost } from "./window/desktopHost.ts";
import { WorkspaceSidebar } from "./window/sidebar/WorkspaceSidebar.tsx";
import { WorkspaceNotice } from "./window/WorkspaceNotice.tsx";
import { useAirdustWorkspace } from "./workspace/useAirdustWorkspace.ts";
import { describeConnectionProblem } from "./workspace/workspaceProblem.ts";
import { isInboxListShown, readNoteReminders } from "./workspace/workspaceSlices.ts";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

function ActiveWorkspacePane({ ws }: { readonly ws: Workspace }) {
  if (isInboxListShown(ws.section)) return <InboxSection ws={ws} />;
  if (ws.section === "calendar") return <CalendarSection ws={ws} />;
  if (ws.section === "notes") {
    return (
      <NotesLibraryView
        notes={ws.libraryNotes}
        openNoteId={ws.openNoteId}
        revision={ws.revision}
        shortcutsDisabled={ws.activeModal !== null || ws.setupStep !== null}
        onOpenNote={ws.setOpenNoteId}
        onOpenSearch={() => ws.setActiveModal("command-palette")}
        onNewNote={(parentId) => void ws.startNote(parentId)}
        onJumpTo={ws.navigateTo}
        sharing={{
          allowSend: ws.snapshot?.allowSend === true,
          accounts: ws.accounts,
          channels: ws.channels,
          directMessages: ws.directMessages,
          onSendToChat: ws.stageChatMessage,
          onSendAsMail: ws.mailNote,
          reminders: readNoteReminders(ws),
        }}
      />
    );
  }
  if (ws.section === "reminders") return <RemindersSection ws={ws} />;
  return <OfflineSectionPane ws={ws} />;
}

/** Root UI shell for Airdust powered live by `airdustd` over RPC + SSE push. */
export function App() {
  const ws = useAirdustWorkspace();
  return (
    <MeetingsNowContext value={ws.snapshot?.meetingsNow}>
      <div
        data-section={ws.section}
        data-sidebar-collapsed={!ws.sidebarOpen}
        data-desktop-host={isDesktopHost()}
        data-wide-list={isInboxListShown(ws.section) && ws.look.inboxLines === "one"}
        className="airdust-window relative grid h-screen w-screen overflow-clip outline-none"
      >
        <WorkspaceSidebar ws={ws} />
        <div className="contents" inert={ws.lobbyCall !== null}>
          {ws.snapshot === null ? (
            <main className="airdust-sheet-canvas col-span-2" />
          ) : (
            <EventFormProvider ws={ws}>
              <ActiveWorkspacePane ws={ws} />
            </EventFormProvider>
          )}
        </div>
        <WorkspaceNotice notice={describeConnectionProblem(ws)} />
        <AppOverlays ws={ws} />
      </div>
    </MeetingsNowContext>
  );
}
