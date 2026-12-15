import type {
  Account,
  ActivityItem,
  BookmarkedMessage,
  CalendarEvent,
  CallQualityPreset,
  CallSnapshot,
  Conversation,
  DesktopCommandLineTool,
  DesktopLaunchAtLogin,
  DesktopUpdateState,
  EngineStatus,
  LocalConnection,
  MeetingRsvpAction,
  Message,
  MessageMention,
  PresenceInfo,
  ScopeCounts,
  SearchResult,
  SettableAvailability,
  Team,
  ThemeMode,
  ThemeState,
} from "@teamdust/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Stream from "effect/Stream";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  WebRtcCallEngine,
  type CallMediaStats,
  type RemoteMediaTrack,
} from "./calling/WebRtcCallEngine.ts";
import { ActivityPane } from "./components/ActivityPane.tsx";
import { CalendarPane } from "./components/CalendarPane.tsx";
import { CallPreJoinModal, type CallLaunchTarget } from "./components/CallPreJoinModal.tsx";
import { CallAudioSinks, CallMiniBar, CallStage } from "./components/CallStage.tsx";
import { CommandPalette, type PaletteAction } from "./components/CommandPalette.tsx";
import {
  ConversationList,
  type ChatKindFilter,
  type SavedTab,
  type SelectedConversation,
} from "./components/ConversationList.tsx";
import {
  ForwardMessageModal,
  NewChatModal,
  ShortcutsModal,
  SnoozeModal,
} from "./components/Modals.tsx";
import { NavRail, type Place } from "./components/NavRail.tsx";
import { SearchPane } from "./components/SearchPane.tsx";
import { ThreadPane } from "./components/ThreadPane.tsx";
import { Button } from "./components/ui/button.tsx";
import { useDraftConversationIds } from "./lib/drafts.ts";
import { SETTABLE_AVAILABILITY } from "./lib/presence.ts";
import { tenantAccentColor } from "./lib/tenantColor.ts";
import { applyThemeState } from "./lib/themeApply.ts";
import { useNowMillis } from "./lib/useNow.ts";
import { TeamdustClient } from "./rpc/client.ts";
import { runTeamdust } from "./rpc/runtime.ts";

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

const KIND_EMPTY_TEXT: Record<ChatKindFilter, string> = {
  all: "No chats yet.",
  dm: "No direct chats.",
  group: "No group chats.",
  meeting: "No meeting chats.",
};

function conversationNoun(conversation: Conversation): string {
  return conversation.kind === "channel" ? "channel" : "chat";
}

function describeAppUpdateState(state: DesktopUpdateState | null): string | undefined {
  if (state === null) return undefined;
  switch (state.status) {
    case "downloaded":
      return state.downloadedVersion === null
        ? "Restart to install"
        : `Restart for v${state.downloadedVersion}`;
    case "downloading":
      return `Downloading ${state.progressPercent ?? 0}%`;
    case "available":
      return state.availableVersion === null
        ? "Downloading update"
        : `Downloading v${state.availableVersion}`;
    case "checking":
      return "Checking…";
    case "upToDate":
      return `Up to date (v${state.currentVersion})`;
    case "disabled":
      return state.message ?? undefined;
    case "idle":
    case "error":
      return `v${state.currentVersion}`;
  }
}

function describeLaunchAtLogin(
  state: DesktopLaunchAtLogin | null,
  error: string | null,
): string | undefined {
  if (error !== null) return error;
  if (state === null) return undefined;
  if (!state.canChange) return "Installed macOS app only";
  if (state.needsApproval) return "Approve in System Settings";
  return state.enabled ? "On" : "Off";
}

function describeCommandLineTool(
  tool: DesktopCommandLineTool | null,
  error: string | null,
): string | undefined {
  if (error !== null) return error;
  if (tool === null) return undefined;
  if (tool.path === null) return "Installed app only";
  if (tool.problem !== null) return tool.problem;
  return tool.linkedAt !== null
    ? "Linked in ~/.local/bin (ensure it is in PATH)"
    : "Link into ~/.local/bin";
}

const EMPTY_COUNTS: ScopeCounts = {
  unreadChats: 0,
  unreadChannels: 0,
  unreadActivity: 0,
  savedCount: 0,
  bookmarkedCount: 0,
  snoozedCount: 0,
  upcomingMeetingsToday: 0,
};

const MESSAGE_PAGE_SIZE = 50;

interface TypingEntry {
  readonly userMri: string;
  readonly displayName: string;
  readonly expiresAtMs: number;
}

function mergeMessages(
  existing: ReadonlyArray<Message>,
  incoming: ReadonlyArray<Message>,
): ReadonlyArray<Message> {
  if (incoming.length === 0) return existing;
  const byId = new Map<string, Message>();
  for (const item of existing) byId.set(item.id, item);
  for (const item of incoming) byId.set(item.id, item);
  return [...byId.values()].sort((a, b) => {
    const byTime = a.createdAt.localeCompare(b.createdAt);
    return byTime !== 0 ? byTime : a.id.localeCompare(b.id);
  });
}

function fetchMessagesPage(options: {
  readonly tenantId: string;
  readonly conversationId: string;
  readonly rootMessageId?: string | undefined;
  readonly before?: string | undefined;
  readonly limit?: number | undefined;
}) {
  return runTeamdust(
    Effect.gen(function* () {
      const rpc = yield* TeamdustClient;
      return yield* rpc["messages.list"]({
        tenantId: options.tenantId,
        conversationId: options.conversationId,
        ...(options.rootMessageId ? { rootMessageId: options.rootMessageId } : {}),
        ...(options.before ? { before: options.before } : {}),
        limit: options.limit ?? MESSAGE_PAGE_SIZE,
      });
    }),
  );
}

function fetchCoreSnapshot() {
  return runTeamdust(
    Effect.gen(function* () {
      const rpc = yield* TeamdustClient;
      const [status, accounts, themeState, connections] = yield* Effect.all(
        [
          rpc["engine.getStatus"](),
          rpc["accounts.list"]().pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<Account>)),
          rpc["themes.list"](),
          rpc["localAccess.list"](),
        ],
        { concurrency: "unbounded" },
      );
      if (status.state === "needsTeams" || accounts.length === 0) {
        return {
          status,
          accounts,
          counts: EMPTY_COUNTS,
          conversations: [] as ReadonlyArray<Conversation>,
          teams: [] as ReadonlyArray<Team>,
          calendar: [] as ReadonlyArray<CalendarEvent>,
          activity: [] as ReadonlyArray<ActivityItem>,
          presence: [] as ReadonlyArray<PresenceInfo>,
          bookmarkedMessages: [] as ReadonlyArray<BookmarkedMessage>,
          themeState,
          connections,
        };
      }
      const [counts, conversations, teams, calendar, activity, presence, bookmarkedMessages] =
        yield* Effect.all(
          [
            rpc["counts.get"]({}),
            rpc["conversations.list"]({}),
            rpc["teams.list"]({}),
            rpc["calendar.list"]({}),
            rpc["activity.list"]({}),
            rpc["presence.get"]({ mris: [] }),
            rpc["messages.listBookmarked"]({}),
          ],
          { concurrency: "unbounded" },
        );
      return {
        status,
        accounts,
        counts,
        conversations,
        teams,
        calendar,
        activity,
        presence,
        bookmarkedMessages,
        themeState,
        connections,
      };
    }),
  );
}

export function App() {
  const nowMillis = useNowMillis();
  const [status, setStatus] = useState<EngineStatus | null>(null);
  const [accounts, setAccounts] = useState<ReadonlyArray<Account>>([]);
  const [counts, setCounts] = useState<ScopeCounts | null>(null);
  const [conversations, setConversations] = useState<ReadonlyArray<Conversation>>([]);
  const [teams, setTeams] = useState<ReadonlyArray<Team>>([]);
  const [calendar, setCalendar] = useState<ReadonlyArray<CalendarEvent>>([]);
  const [activity, setActivity] = useState<ReadonlyArray<ActivityItem>>([]);
  const [presenceList, setPresenceList] = useState<ReadonlyArray<PresenceInfo>>([]);
  const [bookmarkedMessages, setBookmarkedMessages] = useState<ReadonlyArray<BookmarkedMessage>>(
    [],
  );
  const [themeState, setThemeState] = useState<ThemeState | null>(null);
  const [localConnections, setLocalConnections] = useState<ReadonlyArray<LocalConnection>>([]);
  const [appUpdate, setAppUpdate] = useState<DesktopUpdateState | null>(null);
  const [launchAtLogin, setLaunchAtLogin] = useState<DesktopLaunchAtLogin | null>(null);
  const [launchAtLoginError, setLaunchAtLoginError] = useState<string | null>(null);
  const [cliTool, setCliTool] = useState<DesktopCommandLineTool | null>(null);
  const [cliToolError, setCliToolError] = useState<string | null>(null);

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [place, setPlace] = useState<Place>("chats");
  const [kindFilter, setKindFilter] = useState<ChatKindFilter>("all");
  const [savedTab, setSavedTab] = useState<SavedTab>("chats");
  const [searchActive, setSearchActive] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<ReadonlyArray<SearchResult>>([]);
  const [searching, setSearching] = useState(false);

  const [selected, setSelected] = useState<SelectedConversation | null>(null);
  const [messages, setMessages] = useState<ReadonlyArray<Message>>([]);
  const [pagination, setPagination] = useState<{
    readonly tenantId: string | null;
    readonly conversationId: string | null;
    readonly hasMore: boolean;
    readonly nextBefore: string | null;
  }>({ tenantId: null, conversationId: null, hasMore: false, nextBefore: null });
  const [loadingOlderTarget, setLoadingOlderTarget] = useState<SelectedConversation | null>(null);
  const [typingByConversation, setTypingByConversation] = useState<
    Readonly<Record<string, ReadonlyArray<TypingEntry>>>
  >({});
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [threadRoot, setThreadRoot] = useState<Message | null>(null);
  const [threadReplies, setThreadReplies] = useState<ReadonlyArray<Message>>([]);
  const [forwardTarget, setForwardTarget] = useState<Message | null>(null);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [manualUnreadSelection, setManualUnreadSelection] = useState<SelectedConversation | null>(
    null,
  );
  const [windowFocused, setWindowFocused] = useState<boolean>(
    () => typeof document !== "undefined" && !document.hidden && document.hasFocus(),
  );
  const [error, setError] = useState<string | null>(null);

  const [callLaunchTarget, setCallLaunchTarget] = useState<CallLaunchTarget | null>(null);
  const [callJoining, setCallJoining] = useState(false);
  const [callJoinError, setCallJoinError] = useState<string | null>(null);
  const [activeCall, setActiveCall] = useState<CallSnapshot | null>(null);
  const [callMinimized, setCallMinimized] = useState(false);
  const [localCallStream, setLocalCallStream] = useState<MediaStream | null>(null);
  const [remoteCallTracks, setRemoteCallTracks] = useState<ReadonlyArray<RemoteMediaTrack>>([]);
  const [callStats, setCallStats] = useState<CallMediaStats>({
    audioCodec: null,
    videoCodec: null,
    rttMs: null,
    sendKbps: 0,
    recvKbps: 0,
    packetLossPct: null,
    resolution: null,
    iceState: "idle",
  });

  const callEngineRef = useRef<WebRtcCallEngine | null>(null);
  const activeCallRef = useRef<CallSnapshot | null>(null);

  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);

  const getCallEngine = useCallback((): WebRtcCallEngine => {
    if (callEngineRef.current !== null) return callEngineRef.current;
    const engine = new WebRtcCallEngine({
      onLocalStreamChange: (stream) => setLocalCallStream(stream),
      onRemoteTracksChange: (tracks) => setRemoteCallTracks(tracks),
      onStatsChange: (stats) => setCallStats(stats),
      onScreenShareStopped: () => {
        const current = activeCallRef.current;
        if (current === null) return;
        void runTeamdust(
          Effect.gen(function* () {
            const rpc = yield* TeamdustClient;
            yield* rpc["calls.updateLocalState"]({
              callId: current.callId,
              screenSharing: false,
            });
          }),
        );
      },
      onRenegotiationOffer: async (sdpOffer, audioOnly) => {
        const current = activeCallRef.current;
        if (current === null) return false;
        const exit = await runTeamdust(
          Effect.gen(function* () {
            const rpc = yield* TeamdustClient;
            return yield* rpc["calls.sendRenegotiationOffer"]({
              callId: current.callId,
              sdpOffer,
              audioOnly,
            });
          }),
        );
        return Exit.isSuccess(exit);
      },
    });
    callEngineRef.current = engine;
    return engine;
  }, []);

  useEffect(() => {
    return () => {
      callEngineRef.current?.dispose();
      callEngineRef.current = null;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        yield* Stream.runForEach(rpc["calls.subscribe"](), (event) =>
          Effect.sync(() => {
            if (event._tag === "StateChanged") {
              setActiveCall(event.snapshot);
              if (event.snapshot === null) {
                callEngineRef.current?.dispose();
                setCallMinimized(false);
              }
            } else if (event._tag === "RemoteAnswer") {
              void getCallEngine()
                .applyRemoteAnswer(event.sdp)
                .catch(() => {});
            } else if (event._tag === "RemoteOffer") {
              void getCallEngine()
                .handleRemoteOffer(event.sdp)
                .then((sdpAnswer) => {
                  if (sdpAnswer.length === 0) return;
                  return runTeamdust(
                    Effect.gen(function* () {
                      const client = yield* TeamdustClient;
                      yield* client["calls.sendRenegotiationAnswer"]({
                        callId: event.callId,
                        sdpAnswer,
                        mediaAnswerUrl: event.mediaAnswerUrl,
                        mediaLegId: event.mediaLegId,
                      });
                    }),
                  );
                })
                .catch(() => {});
            } else if (event._tag === "CallEnded") {
              callEngineRef.current?.dispose();
              setActiveCall(null);
              setCallMinimized(false);
            }
          }),
        );
      }),
      { signal: controller.signal },
    );
    return () => {
      controller.abort();
    };
  }, []);

  const handleConfirmJoinCall = useCallback(
    async (options: { readonly audioOnly: boolean; readonly qualityPreset: CallQualityPreset }) => {
      const target = callLaunchTarget;
      if (target === null || callJoining) return;
      if (activeCallRef.current !== null) {
        setCallJoinError("Already in an active call. Leave the current call first.");
        return;
      }
      setCallJoining(true);
      setCallJoinError(null);
      const activeTenantId = status?.activeTenantId ?? undefined;
      try {
        const prepResult = await runTeamdust(
          Effect.gen(function* () {
            const rpc = yield* TeamdustClient;
            return yield* rpc["calls.prepareMedia"](
              activeTenantId ? { tenantId: activeTenantId } : {},
            );
          }),
        );
        if (Exit.isFailure(prepResult)) {
          setCallJoinError(String(prepResult.cause));
          return;
        }
        if (activeCallRef.current !== null) {
          setCallJoinError("Already in an active call. Leave the current call first.");
          return;
        }
        const engine = getCallEngine();
        const sdpOffer = await engine.createOfferSession({
          iceServers: prepResult.value.iceServers,
          audioOnly: options.audioOnly,
          qualityPreset: options.qualityPreset,
        });
        const joinResult = await runTeamdust(
          Effect.gen(function* () {
            const rpc = yield* TeamdustClient;
            if (target.kind === "meeting" && target.joinUrl) {
              return yield* rpc["calls.joinMeeting"]({
                ...(activeTenantId ? { tenantId: activeTenantId } : {}),
                joinUrl: target.joinUrl,
                title: target.title,
                ...(target.conversationId ? { conversationId: target.conversationId } : {}),
                sdpOffer,
                audioOnly: options.audioOnly,
                qualityPreset: options.qualityPreset,
              });
            }
            return yield* rpc["calls.startOneToOne"]({
              ...(activeTenantId ? { tenantId: activeTenantId } : {}),
              peerMri: target.peerMri ?? "",
              peerDisplayName: target.peerDisplayName ?? target.title,
              ...(target.conversationId ? { conversationId: target.conversationId } : {}),
              sdpOffer,
              audioOnly: options.audioOnly,
              qualityPreset: options.qualityPreset,
            });
          }),
        );
        if (Exit.isFailure(joinResult)) {
          engine.dispose();
          setCallJoinError(String(joinResult.cause));
          return;
        }
        setActiveCall(joinResult.value);
        setCallMinimized(false);
        setCallLaunchTarget(null);
      } catch (err) {
        callEngineRef.current?.dispose();
        setCallJoinError(err instanceof Error ? err.message : String(err));
      } finally {
        setCallJoining(false);
      }
    },
    [callJoining, callLaunchTarget, getCallEngine, status?.activeTenantId],
  );

  const handleToggleCallMute = useCallback(() => {
    const current = activeCallRef.current;
    if (current === null) return;
    const nextMuted = !current.muted;
    callEngineRef.current?.setMuted(nextMuted);
    void runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        yield* rpc["calls.updateLocalState"]({ callId: current.callId, muted: nextMuted });
      }),
    );
  }, []);

  const handleToggleCallCamera = useCallback(() => {
    const current = activeCallRef.current;
    if (current === null) return;
    const nextCamera = !current.cameraOn;
    void getCallEngine()
      .setCameraEnabled(nextCamera)
      .then((actual) =>
        runTeamdust(
          Effect.gen(function* () {
            const rpc = yield* TeamdustClient;
            yield* rpc["calls.updateLocalState"]({
              callId: current.callId,
              cameraOn: actual,
              ...(actual ? { audioOnly: false } : {}),
            });
          }),
        ),
      );
  }, [getCallEngine]);

  const handleToggleCallScreenShare = useCallback(() => {
    const current = activeCallRef.current;
    if (current === null) return;
    const nextShare = !current.screenSharing;
    void getCallEngine()
      .setScreenShareEnabled(nextShare)
      .then((actual) =>
        runTeamdust(
          Effect.gen(function* () {
            const rpc = yield* TeamdustClient;
            yield* rpc["calls.updateLocalState"]({
              callId: current.callId,
              screenSharing: actual,
            });
          }),
        ),
      );
  }, [getCallEngine]);

  const handleSelectCallPreset = useCallback(
    (preset: CallQualityPreset) => {
      const current = activeCallRef.current;
      if (current === null) return;
      void getCallEngine()
        .applyQualityParameters(preset)
        .then((cameraActive) =>
          runTeamdust(
            Effect.gen(function* () {
              const rpc = yield* TeamdustClient;
              yield* rpc["calls.updateLocalState"]({
                callId: current.callId,
                qualityPreset: preset,
                audioOnly: preset === "audio",
                cameraOn: cameraActive,
              });
            }),
          ),
        );
    },
    [getCallEngine],
  );

  const handleLeaveCall = useCallback(() => {
    const current = activeCallRef.current;
    callEngineRef.current?.dispose();
    setActiveCall(null);
    setCallMinimized(false);
    if (current === null) return;
    void runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        yield* rpc["calls.leave"]({ callId: current.callId });
      }),
    );
  }, []);

  const selectedRef = useRef<SelectedConversation | null>(null);
  const threadRootRef = useRef<Message | null>(null);
  const conversationsRef = useRef<ReadonlyArray<Conversation>>([]);
  const paginationRef = useRef(pagination);
  const loadingOlderRef = useRef(false);
  const messagesLoadSeqRef = useRef(0);
  const notifiedMessageIdsRef = useRef<Set<string>>(new Set());
  const lastTypingSentAtRef = useRef<Map<string, number>>(new Map());
  const refreshInFlightRef = useRef(false);
  const refreshPendingRef = useRef(false);
  const refreshSeqRef = useRef(0);
  const latestAppliedSeqRef = useRef(0);

  const hasMoreMessages =
    selected !== null &&
    pagination.tenantId === selected.tenantId &&
    pagination.conversationId === selected.conversationId &&
    pagination.hasMore;
  const loadingOlderMessages =
    selected !== null &&
    loadingOlderTarget !== null &&
    loadingOlderTarget.tenantId === selected.tenantId &&
    loadingOlderTarget.conversationId === selected.conversationId;

  const refreshDesktopSettings = useCallback(() => {
    const desktop = window.teamdustDesktop;
    if (desktop === undefined) return;
    void desktop
      .getLaunchAtLogin()
      .then((next) => {
        if (next) {
          setLaunchAtLogin(next);
          setLaunchAtLoginError(null);
        }
      })
      .catch(() => undefined);
    void desktop
      .getCommandLineTool()
      .then((next) => {
        if (next) {
          setCliTool(next);
          setCliToolError(null);
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const desktop = window.teamdustDesktop;
    if (desktop === undefined) return;
    let active = true;
    const stop = desktop.onAppUpdateState((next) => {
      if (active) setAppUpdate(next);
    });
    void desktop
      .getAppUpdateState()
      .then((next) => {
        if (active && next) setAppUpdate(next);
      })
      .catch(() => undefined);
    refreshDesktopSettings();
    const onFocus = () => refreshDesktopSettings();
    window.addEventListener("focus", onFocus);
    return () => {
      active = false;
      window.removeEventListener("focus", onFocus);
      stop();
    };
  }, [refreshDesktopSettings]);

  useEffect(() => {
    if (paletteOpen) {
      refreshDesktopSettings();
    }
  }, [paletteOpen, refreshDesktopSettings]);

  useEffect(() => {
    selectedRef.current = selected;
  }, [selected]);

  useEffect(() => {
    threadRootRef.current = threadRoot;
  }, [threadRoot]);

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  useEffect(() => {
    paginationRef.current = pagination;
  }, [pagination]);

  const applySnapshot = useCallback(
    (result: Awaited<ReturnType<typeof fetchCoreSnapshot>>, seq: number) => {
      if (seq < latestAppliedSeqRef.current) return null;
      latestAppliedSeqRef.current = seq;
      if (Exit.isFailure(result)) {
        setError(String(result.cause));
        return null;
      }
      const data = result.value;
      setError(null);
      setStatus(data.status);
      setAccounts(data.accounts);
      setCounts(data.counts);
      setConversations(data.conversations);
      setTeams(data.teams);
      setCalendar(data.calendar);
      setActivity(data.activity);
      setPresenceList(data.presence);
      setBookmarkedMessages(data.bookmarkedMessages);
      setThemeState(data.themeState);
      setLocalConnections(data.connections);
      applyThemeState(data.themeState);
      setSelected((prev) => {
        if (
          prev !== null &&
          data.conversations.some(
            (c) => c.tenantId === prev.tenantId && c.id === prev.conversationId,
          )
        ) {
          return prev;
        }
        const fallback =
          data.conversations.find((c) => c.kind !== "channel") ?? data.conversations[0] ?? null;
        return fallback === null
          ? null
          : { tenantId: fallback.tenantId, conversationId: fallback.id };
      });
      return data;
    },
    [],
  );

  const refreshSnapshot = useCallback(async () => {
    if (refreshInFlightRef.current) {
      refreshPendingRef.current = true;
      return null;
    }
    refreshInFlightRef.current = true;
    let latest: ReturnType<typeof applySnapshot> = null;
    try {
      do {
        refreshPendingRef.current = false;
        const seq = ++refreshSeqRef.current;
        latest = applySnapshot(await fetchCoreSnapshot(), seq);
      } while (refreshPendingRef.current);
    } finally {
      refreshInFlightRef.current = false;
    }
    return latest;
  }, [applySnapshot]);

  const applyMessagesPage = useCallback(
    (
      tenantId: string,
      conversationId: string,
      page: {
        readonly messages: ReadonlyArray<Message>;
        readonly hasMore: boolean;
        readonly nextBefore: string | null;
      },
      preserveOlder: boolean,
    ) => {
      if (
        preserveOlder &&
        paginationRef.current.tenantId === tenantId &&
        paginationRef.current.conversationId === conversationId
      ) {
        setMessages((prev) => mergeMessages(prev, page.messages));
        return;
      }
      setMessages(page.messages);
      setPagination({
        tenantId,
        conversationId,
        hasMore: page.hasMore,
        nextBefore: page.nextBefore,
      });
      setLoadingOlderTarget(null);
    },
    [],
  );

  const loadMessagesFor = useCallback(
    async (
      tenantId: string,
      conversationId: string,
      options?: { readonly preserveOlder?: boolean },
    ) => {
      const preserveOlder = options?.preserveOlder ?? false;
      const seq = ++messagesLoadSeqRef.current;
      if (!preserveOlder) {
        loadingOlderRef.current = false;
      }
      const result = await fetchMessagesPage({
        tenantId,
        conversationId,
        limit: MESSAGE_PAGE_SIZE,
      });
      if (
        Exit.isSuccess(result) &&
        selectedRef.current?.tenantId === tenantId &&
        selectedRef.current?.conversationId === conversationId &&
        seq === messagesLoadSeqRef.current
      ) {
        applyMessagesPage(tenantId, conversationId, result.value, preserveOlder);
      }
    },
    [applyMessagesPage],
  );

  const loadOlderMessages = useCallback(async () => {
    const current = selectedRef.current;
    const currentPagination = paginationRef.current;
    if (
      current === null ||
      loadingOlderRef.current ||
      currentPagination.tenantId !== current.tenantId ||
      currentPagination.conversationId !== current.conversationId ||
      !currentPagination.hasMore ||
      currentPagination.nextBefore === null
    ) {
      return;
    }
    const { tenantId, conversationId } = current;
    const cursor = currentPagination.nextBefore;
    loadingOlderRef.current = true;
    setLoadingOlderTarget(current);
    try {
      const result = await fetchMessagesPage({
        tenantId,
        conversationId,
        before: cursor,
        limit: MESSAGE_PAGE_SIZE,
      });
      if (
        Exit.isSuccess(result) &&
        selectedRef.current?.tenantId === tenantId &&
        selectedRef.current?.conversationId === conversationId
      ) {
        const page = result.value;
        setMessages((prev) => mergeMessages(prev, page.messages));
        setPagination({
          tenantId,
          conversationId,
          hasMore: page.hasMore,
          nextBefore: page.nextBefore,
        });
      }
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlderTarget((prev) =>
        prev !== null && prev.tenantId === tenantId && prev.conversationId === conversationId
          ? null
          : prev,
      );
    }
  }, []);

  const loadThreadReplies = useCallback(
    async (tenantId: string, conversationId: string, rootId: string) => {
      const result = await fetchMessagesPage({
        tenantId,
        conversationId,
        rootMessageId: rootId,
        limit: 100,
      });
      if (
        Exit.isSuccess(result) &&
        selectedRef.current?.tenantId === tenantId &&
        selectedRef.current?.conversationId === conversationId &&
        threadRootRef.current?.id === rootId
      ) {
        setThreadReplies(result.value.messages);
      }
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    const seq = ++refreshSeqRef.current;
    void fetchCoreSnapshot().then((result) => {
      if (!cancelled) applySnapshot(result, seq);
    });
    return () => {
      cancelled = true;
    };
  }, [applySnapshot]);

  useEffect(() => {
    const allEntries = Object.values(typingByConversation).flat();
    if (allEntries.length === 0) return;
    const now = Date.now();
    const earliestExpiry = Math.min(...allEntries.map((entry) => entry.expiresAtMs));
    const waitMs = Math.max(50, earliestExpiry - now + 20);
    const timer = window.setTimeout(() => {
      const cutoff = Date.now();
      setTypingByConversation((prev) => {
        let changed = false;
        const next: Record<string, ReadonlyArray<TypingEntry>> = {};
        for (const [convId, list] of Object.entries(prev)) {
          const active = list.filter((entry) => entry.expiresAtMs > cutoff);
          if (active.length !== list.length) changed = true;
          if (active.length > 0) next[convId] = active;
        }
        return changed ? next : prev;
      });
    }, waitMs);
    return () => {
      window.clearTimeout(timer);
    };
  }, [typingByConversation]);

  useEffect(() => {
    const controller = new AbortController();
    void runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        yield* Stream.runForEach(rpc["changes.subscribe"](), (change) =>
          Effect.gen(function* () {
            const nowMs = yield* Clock.currentTimeMillis;
            if (change._tag === "TypingIndicator") {
              const parsedExpiry = Date.parse(change.expiresAt);
              const expiresAtMs = Number.isFinite(parsedExpiry) ? parsedExpiry : nowMs + 6_000;
              setTypingByConversation((prev) => {
                const current = prev[change.conversationId] ?? [];
                const withoutUser = current.filter((entry) => entry.userMri !== change.userMri);
                const updated = change.isTyping
                  ? [
                      ...withoutUser,
                      {
                        userMri: change.userMri,
                        displayName: change.displayName,
                        expiresAtMs,
                      },
                    ]
                  : withoutUser;
                if (updated.length === 0) {
                  if (!(change.conversationId in prev)) return prev;
                  const copy = { ...prev };
                  delete copy[change.conversationId];
                  return copy;
                }
                return { ...prev, [change.conversationId]: updated };
              });
              return;
            }

            if (change._tag === "SnoozeExpired") {
              window.teamdustDesktop?.showNotification({
                title: change.title,
                body: "Snoozed conversation is back",
                conversationId: change.conversationId,
              });
              void refreshSnapshot();
              return;
            }

            if (change._tag === "MessagesUpdated") {
              const incoming = change.incoming;
              if (incoming !== undefined) {
                setManualUnreadSelection((prev) =>
                  prev !== null &&
                  prev.tenantId === change.tenantId &&
                  prev.conversationId === change.conversationId
                    ? null
                    : prev,
                );
                setTypingByConversation((prev) => {
                  if (!(change.conversationId in prev)) return prev;
                  const copy = { ...prev };
                  delete copy[change.conversationId];
                  return copy;
                });

                const isUnfocused = document.hidden || !document.hasFocus();
                if (
                  !incoming.isSelf &&
                  isUnfocused &&
                  !notifiedMessageIdsRef.current.has(incoming.messageId)
                ) {
                  const notifyWithConversation = (conv: Conversation | undefined) => {
                    if (conv?.muted) return;
                    const seen = notifiedMessageIdsRef.current;
                    if (seen.has(incoming.messageId)) return;
                    seen.add(incoming.messageId);
                    if (seen.size > 200) {
                      const oldest = seen.values().next().value;
                      if (oldest !== undefined) seen.delete(oldest);
                    }
                    const title = conv?.title ?? incoming.fromDisplayName;
                    const body =
                      conv && conv.kind !== "dm"
                        ? `${incoming.fromDisplayName}: ${incoming.preview}`
                        : incoming.preview;
                    window.teamdustDesktop?.showNotification({
                      title,
                      body: body || "New message",
                      conversationId: change.conversationId,
                    });
                  };

                  const cachedConv = conversationsRef.current.find(
                    (c) => c.tenantId === change.tenantId && c.id === change.conversationId,
                  );
                  if (cachedConv !== undefined) {
                    notifyWithConversation(cachedConv);
                  } else {
                    void refreshSnapshot().then((data) => {
                      const fetched = data?.conversations.find(
                        (c) => c.tenantId === change.tenantId && c.id === change.conversationId,
                      );
                      notifyWithConversation(fetched);
                    });
                  }
                }
              }

              if (
                selectedRef.current?.tenantId === change.tenantId &&
                selectedRef.current?.conversationId === change.conversationId
              ) {
                void loadMessagesFor(change.tenantId, change.conversationId, {
                  preserveOlder: true,
                });
                if (threadRootRef.current !== null) {
                  void loadThreadReplies(
                    change.tenantId,
                    change.conversationId,
                    threadRootRef.current.id,
                  );
                }
              }
            }

            void refreshSnapshot();
          }),
        );
      }),
      { signal: controller.signal },
    );
    return () => {
      controller.abort();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        yield* Stream.runForEach(rpc["engine.subscribeStatus"](), (nextStatus) =>
          Effect.sync(() => {
            setStatus(nextStatus);
          }),
        );
      }),
      { signal: controller.signal },
    );
    return () => {
      controller.abort();
    };
  }, []);

  useEffect(() => {
    if (themeState === null || themeState.choice.appearance !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyThemeState(themeState);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [themeState]);

  useEffect(() => {
    if (selected === null) return;
    let cancelled = false;
    const seq = ++messagesLoadSeqRef.current;
    loadingOlderRef.current = false;
    void fetchMessagesPage({
      tenantId: selected.tenantId,
      conversationId: selected.conversationId,
      limit: MESSAGE_PAGE_SIZE,
    }).then((result) => {
      if (cancelled || seq !== messagesLoadSeqRef.current) return;
      if (Exit.isSuccess(result)) {
        applyMessagesPage(selected.tenantId, selected.conversationId, result.value, false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [applyMessagesPage, selected]);

  useEffect(() => {
    if (selected === null || threadRoot === null) return;
    void loadThreadReplies(selected.tenantId, selected.conversationId, threadRoot.id);
  }, [loadThreadReplies, selected, threadRoot]);

  const selectConversation = useCallback((next: SelectedConversation) => {
    setSelected((prev) => {
      if (
        prev !== null &&
        prev.tenantId === next.tenantId &&
        prev.conversationId === next.conversationId
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  const selectConversationById = useCallback(
    (conversationId: string, nextPlace?: Place): Conversation | null => {
      const target = conversationsRef.current.find((c) => c.id === conversationId);
      if (target === undefined) return null;
      if (nextPlace !== undefined) {
        setPlace(nextPlace);
      }
      selectConversation({ tenantId: target.tenantId, conversationId: target.id });
      setReplyTo(null);
      setThreadRoot(null);
      return target;
    },
    [selectConversation],
  );

  useEffect(() => {
    const syncFocus = () => {
      setWindowFocused(!document.hidden && document.hasFocus());
    };
    window.addEventListener("focus", syncFocus);
    window.addEventListener("blur", syncFocus);
    document.addEventListener("visibilitychange", syncFocus);
    return () => {
      window.removeEventListener("focus", syncFocus);
      window.removeEventListener("blur", syncFocus);
      document.removeEventListener("visibilitychange", syncFocus);
    };
  }, []);

  useEffect(() => {
    if (counts === null) return;
    const totalUnread = counts.unreadChats + counts.unreadChannels + counts.unreadActivity;
    window.teamdustDesktop?.setBadgeCount(totalUnread);
  }, [counts]);

  useEffect(() => {
    const unsubscribe = window.teamdustDesktop?.onNotificationClick((conversationId) => {
      selectConversationById(conversationId, "chats");
    });
    return () => {
      unsubscribe?.();
    };
  }, [selectConversationById]);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!searchActive || trimmed.length === 0) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setSearching(true);
      void runTeamdust(
        Effect.gen(function* () {
          const rpc = yield* TeamdustClient;
          return yield* rpc["messages.search"]({ query: trimmed });
        }),
      ).then((result) => {
        if (cancelled) return;
        setSearching(false);
        if (Exit.isSuccess(result)) setSearchResults(result.value);
      });
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchActive, searchQuery]);

  const presenceByMri = useMemo(() => {
    const map: Record<string, PresenceInfo> = {};
    for (const item of presenceList) map[item.mri] = item;
    return map;
  }, [presenceList]);

  const activeAccount = accounts.find((acc) => acc.active) ?? accounts[0] ?? null;
  const activeAccountColor = activeAccount ? tenantAccentColor(activeAccount.tenantId) : undefined;
  const activeTenantId = status?.activeTenantId ?? activeAccount?.tenantId ?? null;
  const draftConversationIds = useDraftConversationIds(activeTenantId);
  const selfAvailability =
    (activeAccount ? presenceByMri[activeAccount.skypeId]?.availability : undefined) ?? "Available";

  const visibleConversations = useMemo(() => {
    let list = conversations;
    if (searchActive && searchQuery.trim().length > 0) {
      const q = searchQuery.trim().toLowerCase();
      return list.filter(
        (c) =>
          c.title.toLowerCase().includes(q) ||
          c.lastMessageText.toLowerCase().includes(q) ||
          (c.teamName?.toLowerCase().includes(q) ?? false),
      );
    }
    if (place === "chats") {
      list = list.filter((c) => c.kind !== "channel");
      if (kindFilter !== "all") list = list.filter((c) => c.kind === kindFilter);
    } else if (place === "unread") {
      list = list.filter((c) => c.isUnread || c.unreadCount > 0);
    } else if (place === "saved") {
      list = list.filter((c) => c.saved);
    } else if (place === "snoozed") {
      list = list.filter((c) => c.snoozedUntil !== null && Date.parse(c.snoozedUntil) > nowMillis);
    }
    return list;
  }, [conversations, kindFilter, nowMillis, place, searchActive, searchQuery]);

  const showFtsSearchPane = searchActive && searchQuery.trim().length > 0;
  const threadVisible = !showFtsSearchPane && place !== "activity" && place !== "calendar";

  const activeConversation =
    selected === null
      ? null
      : (conversations.find(
          (c) => c.tenantId === selected.tenantId && c.id === selected.conversationId,
        ) ?? null);
  const activeConversationTenantId = activeConversation?.tenantId ?? null;
  const activeConversationId = activeConversation?.id ?? null;
  const activeConversationUnread =
    activeConversation !== null &&
    (activeConversation.isUnread || activeConversation.unreadCount > 0);
  const activeMessagesLoaded =
    activeConversationTenantId !== null &&
    activeConversationId !== null &&
    pagination.tenantId === activeConversationTenantId &&
    pagination.conversationId === activeConversationId;
  const activeManuallyUnread = selected !== null && manualUnreadSelection === selected;

  useEffect(() => {
    if (
      activeConversationTenantId === null ||
      activeConversationId === null ||
      !activeMessagesLoaded ||
      !threadVisible ||
      !windowFocused ||
      status?.mode === "readonly" ||
      !activeConversationUnread ||
      activeManuallyUnread
    ) {
      return;
    }
    const tenantId = activeConversationTenantId;
    const convId = activeConversationId;
    const timer = window.setTimeout(() => {
      if (
        selectedRef.current?.tenantId !== tenantId ||
        selectedRef.current?.conversationId !== convId
      ) {
        return;
      }
      if (document.hidden || !document.hasFocus()) return;
      void runTeamdust(
        Effect.gen(function* () {
          const rpc = yield* TeamdustClient;
          yield* rpc["conversations.markRead"]({
            tenantId,
            conversationId: convId,
            read: true,
          });
        }),
      ).then(() => {
        void refreshSnapshot();
      });
    }, 600);
    return () => {
      window.clearTimeout(timer);
    };
  }, [
    activeConversationId,
    activeConversationTenantId,
    activeConversationUnread,
    activeManuallyUnread,
    activeMessagesLoaded,
    refreshSnapshot,
    status?.mode,
    threadVisible,
    windowFocused,
  ]);

  const openConversation = useCallback(
    (conversationId: string) => {
      const target = selectConversationById(conversationId);
      if (target === null) return;
      setSearchActive(false);
      setSearchQuery("");
      if (target.kind === "channel") {
        setPlace("channel");
      } else if (place === "activity" || place === "calendar") {
        setPlace("chats");
      }
    },
    [place, selectConversationById],
  );

  const toggleRead = useCallback(async () => {
    if (activeConversation === null) return;
    const nextRead = activeConversation.isUnread || activeConversation.unreadCount > 0;
    setManualUnreadSelection(nextRead ? null : selected);
    await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        yield* rpc["conversations.markRead"]({
          tenantId: activeConversation.tenantId,
          conversationId: activeConversation.id,
          read: nextRead,
        });
      }),
    );
    void refreshSnapshot();
  }, [activeConversation, refreshSnapshot, selected]);

  const toggleFavorite = useCallback(async () => {
    if (activeConversation === null) return;
    await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        yield* rpc["conversations.setFavorite"]({
          tenantId: activeConversation.tenantId,
          conversationId: activeConversation.id,
          favorite: !activeConversation.favorite,
        });
      }),
    );
    void refreshSnapshot();
  }, [activeConversation, refreshSnapshot]);

  const toggleMuted = useCallback(async () => {
    if (activeConversation === null) return;
    await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        yield* rpc["conversations.setMuted"]({
          tenantId: activeConversation.tenantId,
          conversationId: activeConversation.id,
          muted: !activeConversation.muted,
        });
      }),
    );
    void refreshSnapshot();
  }, [activeConversation, refreshSnapshot]);

  const handleTyping = useCallback(() => {
    const current = selectedRef.current;
    if (current === null || status?.mode === "readonly") return;
    const convKey = `${current.tenantId}:${current.conversationId}`;
    const now = Date.now();
    const lastSent = lastTypingSentAtRef.current.get(convKey) ?? 0;
    if (now - lastSent < 4_000) return;
    lastTypingSentAtRef.current.set(convKey, now);
    void runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        yield* rpc["messages.sendTyping"]({
          tenantId: current.tenantId,
          conversationId: current.conversationId,
        });
      }),
    );
  }, [status?.mode]);

  const toggleSaved = useCallback(async () => {
    if (activeConversation === null) return;
    await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        yield* rpc["conversations.setSaved"]({
          tenantId: activeConversation.tenantId,
          conversationId: activeConversation.id,
          saved: !activeConversation.saved,
        });
      }),
    );
    void refreshSnapshot();
  }, [activeConversation, refreshSnapshot]);

  const snoozeActive = useCallback(
    async (until: string | null) => {
      if (activeConversation === null) return;
      await runTeamdust(
        Effect.gen(function* () {
          const rpc = yield* TeamdustClient;
          yield* rpc["conversations.snooze"]({
            tenantId: activeConversation.tenantId,
            conversationId: activeConversation.id,
            until,
          });
        }),
      );
      void refreshSnapshot();
    },
    [activeConversation, refreshSnapshot],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key === "\\") {
        event.preventDefault();
        setSidebarCollapsed((collapsed) => !collapsed);
        return;
      }
      if (event.key === "Escape") {
        if (paletteOpen) setPaletteOpen(false);
        else if (newChatOpen) setNewChatOpen(false);
        else if (forwardTarget !== null) setForwardTarget(null);
        else if (snoozeOpen) setSnoozeOpen(false);
        else if (shortcutsOpen) setShortcutsOpen(false);
        else if (searchActive) {
          setSearchActive(false);
          setSearchQuery("");
        } else if (threadRoot !== null) setThreadRoot(null);
        else if (replyTo !== null) setReplyTo(null);
        return;
      }
      if (paletteOpen || newChatOpen || forwardTarget !== null || snoozeOpen || shortcutsOpen) {
        return;
      }
      if (isEditableElement(event.target)) return;

      if (event.key === "/") {
        event.preventDefault();
        if (place === "activity" || place === "calendar" || place === "channel") {
          setPlace("chats");
        }
        setSearchActive(true);
      } else if (event.key === "c") {
        event.preventDefault();
        setNewChatOpen(true);
      } else if (event.key === "j" || event.key === "k") {
        if (visibleConversations.length === 0 || searchActive) return;
        event.preventDefault();
        const currentIdx = visibleConversations.findIndex(
          (c) => c.tenantId === selected?.tenantId && c.id === selected?.conversationId,
        );
        const delta = event.key === "j" ? 1 : -1;
        const nextIdx =
          currentIdx === -1
            ? 0
            : Math.max(0, Math.min(visibleConversations.length - 1, currentIdx + delta));
        const target = visibleConversations[nextIdx];
        if (target) {
          selectConversation({ tenantId: target.tenantId, conversationId: target.id });
          setReplyTo(null);
          setThreadRoot(null);
        }
      } else if (event.key === "u") {
        event.preventDefault();
        void toggleRead();
      } else if (event.key === "f") {
        event.preventDefault();
        void toggleFavorite();
      } else if (event.key === "m") {
        event.preventDefault();
        void toggleMuted();
      } else if (event.key === "s") {
        event.preventDefault();
        void toggleSaved();
      } else if (event.key === "h" && activeConversation !== null) {
        event.preventDefault();
        setSnoozeOpen(true);
      } else if (event.key === "r" && messages.length > 0) {
        event.preventDefault();
        const latest = messages[messages.length - 1];
        if (latest) setReplyTo(latest);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeConversation,
    forwardTarget,
    messages,
    newChatOpen,
    paletteOpen,
    place,
    replyTo,
    searchActive,
    selectConversation,
    selected,
    shortcutsOpen,
    snoozeOpen,
    threadRoot,
    toggleFavorite,
    toggleMuted,
    toggleRead,
    toggleSaved,
    visibleConversations,
  ]);

  const handleSendMessage = async (payload: {
    readonly html: string;
    readonly mentions: ReadonlyArray<MessageMention>;
    readonly subject?: string | undefined;
    readonly rootMessageId?: string | undefined;
  }): Promise<boolean> => {
    if (activeConversation === null) return false;
    const convId = activeConversation.id;
    const tenantId = activeConversation.tenantId;
    const result = await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        return yield* rpc["messages.send"]({
          tenantId,
          conversationId: convId,
          content: payload.html,
          format: "html",
          ...(payload.subject ? { subject: payload.subject } : {}),
          ...(payload.rootMessageId ? { rootMessageId: payload.rootMessageId } : {}),
          ...(replyTo !== null && !payload.rootMessageId ? { replyToMessageId: replyTo.id } : {}),
          ...(payload.mentions.length > 0 ? { mentions: [...payload.mentions] } : {}),
        });
      }),
    );
    if (Exit.isFailure(result)) return false;
    void loadMessagesFor(tenantId, convId, { preserveOlder: true });
    if (payload.rootMessageId) {
      void loadThreadReplies(tenantId, convId, payload.rootMessageId);
    }
    void refreshSnapshot();
    return true;
  };

  const handleSendAttachment = async (file: {
    readonly fileName: string;
    readonly mimeType: string;
    readonly dataBase64: string;
    readonly caption?: string | undefined;
    readonly rootMessageId?: string | undefined;
  }): Promise<boolean> => {
    if (activeConversation === null) return false;
    const convId = activeConversation.id;
    const tenantId = activeConversation.tenantId;
    const result = await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        return yield* rpc["messages.sendAttachment"]({
          tenantId,
          conversationId: convId,
          fileName: file.fileName,
          mimeType: file.mimeType,
          dataBase64: file.dataBase64,
          ...(file.caption ? { caption: file.caption } : {}),
          ...(file.rootMessageId ? { rootMessageId: file.rootMessageId } : {}),
        });
      }),
    );
    if (Exit.isFailure(result)) return false;
    void loadMessagesFor(tenantId, convId, { preserveOlder: true });
    if (file.rootMessageId) {
      void loadThreadReplies(tenantId, convId, file.rootMessageId);
    }
    void refreshSnapshot();
    return true;
  };

  const handleForwardMessage = async (payload: {
    readonly targetConversationId: string;
    readonly comment?: string | undefined;
  }): Promise<boolean> => {
    if (forwardTarget === null || activeAccount === null) return false;
    if (forwardTarget.tenantId !== activeAccount.tenantId) {
      setError(
        `Refused to forward: message belongs to ${forwardTarget.tenantId}, active account is ${activeAccount.tenantId}.`,
      );
      return false;
    }
    const targetConv = conversations.find((c) => c.id === payload.targetConversationId);
    if (targetConv !== undefined && targetConv.tenantId !== activeAccount.tenantId) {
      setError(
        `Refused to forward: target conversation belongs to ${targetConv.tenantId}, active account is ${activeAccount.tenantId}.`,
      );
      return false;
    }
    const tenantId = forwardTarget.tenantId;
    const sourceConvId = forwardTarget.conversationId;
    const msgId = forwardTarget.id;
    const result = await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        return yield* rpc["messages.forward"]({
          tenantId,
          sourceConversationId: sourceConvId,
          messageId: msgId,
          targetConversationId: payload.targetConversationId,
          ...(payload.comment ? { comment: payload.comment } : {}),
        });
      }),
    );
    if (Exit.isFailure(result)) return false;
    if (
      selectedRef.current?.tenantId === tenantId &&
      selectedRef.current?.conversationId === payload.targetConversationId
    ) {
      void loadMessagesFor(tenantId, payload.targetConversationId, { preserveOlder: true });
    }
    void refreshSnapshot();
    return true;
  };

  const handleTogglePin = async (messageId: string, pinned: boolean): Promise<void> => {
    if (activeConversation === null) return;
    const tenantId = activeConversation.tenantId;
    const convId = activeConversation.id;
    await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        yield* rpc["messages.pin"]({ tenantId, conversationId: convId, messageId, pinned });
      }),
    );
    void loadMessagesFor(tenantId, convId, { preserveOlder: true });
  };

  const handleToggleBookmark = async (
    conversationId: string,
    messageId: string,
    bookmarked: boolean,
  ): Promise<void> => {
    const matched =
      conversations.find((c) => c.id === conversationId) ??
      bookmarkedMessages.find((b) => b.message.conversationId === conversationId)?.message;
    const tenantId = matched?.tenantId ?? activeAccount?.tenantId;
    if (!tenantId) return;
    await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        yield* rpc["messages.bookmark"]({ tenantId, conversationId, messageId, bookmarked });
      }),
    );
    if (
      selectedRef.current?.tenantId === tenantId &&
      selectedRef.current?.conversationId === conversationId
    ) {
      void loadMessagesFor(tenantId, conversationId, { preserveOlder: true });
    }
    void refreshSnapshot();
  };

  const handleEditMessage = async (messageId: string, content: string): Promise<boolean> => {
    if (activeConversation === null) return false;
    const tenantId = activeConversation.tenantId;
    const convId = activeConversation.id;
    const result = await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        return yield* rpc["messages.edit"]({
          tenantId,
          conversationId: convId,
          messageId,
          content,
        });
      }),
    );
    if (Exit.isFailure(result)) return false;
    void loadMessagesFor(tenantId, convId, { preserveOlder: true });
    return true;
  };

  const handleDeleteMessage = async (messageId: string): Promise<void> => {
    if (activeConversation === null) return;
    const tenantId = activeConversation.tenantId;
    const convId = activeConversation.id;
    await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        yield* rpc["messages.delete"]({ tenantId, conversationId: convId, messageId });
      }),
    );
    void loadMessagesFor(tenantId, convId, { preserveOlder: true });
  };

  const handleToggleReaction = async (
    messageId: string,
    reactionKey: string,
    currentlyReacted: boolean,
  ): Promise<void> => {
    if (activeConversation === null) return;
    const tenantId = activeConversation.tenantId;
    const convId = activeConversation.id;
    await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        yield* rpc["messages.react"]({
          tenantId,
          conversationId: convId,
          messageId,
          reactionKey,
          action: currentlyReacted ? "remove" : "add",
        });
      }),
    );
    void loadMessagesFor(tenantId, convId, { preserveOlder: true });
  };

  const handleSwitchAccount = useCallback(
    async (tenantId: string) => {
      setSelected(null);
      setMessages([]);
      setPagination({ tenantId: null, conversationId: null, hasMore: false, nextBefore: null });
      setLoadingOlderTarget(null);
      setTypingByConversation({});
      setThreadRoot(null);
      setThreadReplies([]);
      setReplyTo(null);
      setForwardTarget(null);
      await runTeamdust(
        Effect.gen(function* () {
          const rpc = yield* TeamdustClient;
          yield* rpc["accounts.switch"]({ tenantId });
        }),
      );
      void refreshSnapshot();
    },
    [refreshSnapshot],
  );

  const handleSetAvailability = useCallback(
    async (availability: SettableAvailability) => {
      if (activeAccount === null) return;
      const tenantId = activeAccount.tenantId;
      await runTeamdust(
        Effect.gen(function* () {
          const rpc = yield* TeamdustClient;
          yield* rpc["presence.set"]({ tenantId, availability });
        }),
      );
      void refreshSnapshot();
    },
    [activeAccount, refreshSnapshot],
  );

  const handleRsvp = async (eventId: string, action: MeetingRsvpAction) => {
    const matchedEvent = calendar.find((item) => item.id === eventId);
    const tenantId = matchedEvent?.tenantId ?? activeAccount?.tenantId;
    if (!tenantId) return;
    await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        yield* rpc["calendar.rsvp"]({ tenantId, eventId, action });
      }),
    );
    void refreshSnapshot();
  };

  const handleSearchPeople = useCallback(async (query: string) => {
    const result = await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        return yield* rpc["people.search"]({ query });
      }),
    );
    return Exit.isSuccess(result) ? result.value : [];
  }, []);

  const handleCreateChat = async (payload: {
    readonly memberMris: ReadonlyArray<string>;
    readonly topic?: string | undefined;
    readonly initialMessage?: string | undefined;
  }): Promise<boolean> => {
    if (activeAccount === null) return false;
    const tenantId = activeAccount.tenantId;
    const result = await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        return yield* rpc["conversations.create"]({
          tenantId,
          memberMris: [...payload.memberMris],
          ...(payload.topic ? { topic: payload.topic } : {}),
          ...(payload.initialMessage ? { initialMessage: payload.initialMessage } : {}),
        });
      }),
    );
    if (Exit.isFailure(result)) return false;
    setPlace("chats");
    selectConversation({ tenantId: result.value.tenantId, conversationId: result.value.id });
    void refreshSnapshot();
    return true;
  };

  const handleSelectTheme = async (themeId: string) => {
    const result = await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        return yield* rpc["themes.select"]({ themeId });
      }),
    );
    if (Exit.isSuccess(result)) {
      setThemeState(result.value);
      applyThemeState(result.value);
    }
  };

  const handleSetAppearance = async (appearance: ThemeMode) => {
    const result = await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        return yield* rpc["themes.setAppearance"]({ appearance });
      }),
    );
    if (Exit.isSuccess(result)) {
      setThemeState(result.value);
      applyThemeState(result.value);
    }
  };

  const handleCreateConnection = async (name: string) => {
    const result = await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        return yield* rpc["localAccess.create"]({ name });
      }),
    );
    if (Exit.isFailure(result)) return null;
    void refreshSnapshot();
    return result.value;
  };

  const handleRevokeConnection = async (id: string) => {
    await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        yield* rpc["localAccess.revoke"]({ id });
      }),
    );
    void refreshSnapshot();
  };

  const paletteActions = useMemo<ReadonlyArray<PaletteAction>>(() => {
    const updateDetail = describeAppUpdateState(appUpdate);
    const launchAtLoginDetail = describeLaunchAtLogin(launchAtLogin, launchAtLoginError);
    const cliToolDetail = describeCommandLineTool(cliTool, cliToolError);
    const desktopActions: ReadonlyArray<PaletteAction> =
      typeof window !== "undefined" && window.teamdustDesktop !== undefined
        ? [
            {
              id: "check-for-updates",
              label: appUpdate?.status === "downloaded" ? "Restart to update" : "Check for updates",
              ...(updateDetail !== undefined ? { detail: updateDetail } : {}),
              group: "App",
              keywords: "update upgrade version release",
              run: () => {
                setPaletteOpen(false);
                const desktop = window.teamdustDesktop;
                if (desktop === undefined) return;
                if (appUpdate?.status === "downloaded") {
                  void desktop.installAppUpdate();
                } else {
                  void desktop.checkForAppUpdates().then((next) => {
                    if (next !== null) setAppUpdate(next);
                  });
                }
              },
            },
            {
              id: "toggle-launch-at-login",
              label: launchAtLogin?.enabled ? "Disable launch at login" : "Launch at login",
              ...(launchAtLoginDetail !== undefined ? { detail: launchAtLoginDetail } : {}),
              group: "App",
              keywords: "startup login autostart macos",
              run: () => {
                const desktop = window.teamdustDesktop;
                if (desktop === undefined) return;
                void desktop
                  .getLaunchAtLogin()
                  .then((current) => {
                    if (current === null) return null;
                    setLaunchAtLogin(current);
                    if (!current.canChange) return current;
                    return desktop.setLaunchAtLogin(!current.enabled);
                  })
                  .then((next) => {
                    if (next !== null) {
                      setLaunchAtLogin(next);
                      setLaunchAtLoginError(null);
                    }
                  })
                  .catch(() => {
                    setLaunchAtLoginError("Could not update login setting");
                  });
              },
            },
            {
              id: "link-cli-tool",
              label: "Install teamdust CLI",
              ...(cliToolDetail !== undefined ? { detail: cliToolDetail } : {}),
              group: "App",
              keywords: "cli path symlink terminal mcp",
              run: () => {
                const desktop = window.teamdustDesktop;
                if (desktop === undefined) return;
                void desktop
                  .linkCommandLineTool()
                  .then((next) => {
                    if (next !== null) {
                      setCliTool(next);
                      setCliToolError(null);
                    }
                  })
                  .catch(() => {
                    setCliToolError("Could not link CLI");
                  });
              },
            },
          ]
        : [];
    return [
      {
        id: "new-chat",
        label: "New chat",
        group: "Actions",
        keywords: "compose dm message",
        run: () => {
          setPaletteOpen(false);
          setNewChatOpen(true);
        },
      },
      {
        id: "search-messages",
        label: "Search messages",
        group: "Actions",
        keywords: "find query",
        run: () => {
          setPaletteOpen(false);
          if (place === "activity" || place === "calendar" || place === "channel") {
            setPlace("chats");
          }
          setSearchActive(true);
        },
      },
      {
        id: "bookmarked-messages",
        label: "View bookmarked messages",
        group: "Actions",
        keywords: "bookmarks saved messages",
        run: () => {
          setPaletteOpen(false);
          setPlace("saved");
          setSavedTab("messages");
          setSearchActive(false);
          setSearchQuery("");
        },
      },
      {
        id: "sync-now",
        label: "Sync now",
        keywords: "refresh reload",
        group: "Actions",
        run: () => {
          setPaletteOpen(false);
          void runTeamdust(
            Effect.gen(function* () {
              const rpc = yield* TeamdustClient;
              yield* rpc["engine.syncNow"]();
            }),
          ).then(() => void refreshSnapshot());
        },
      },
      {
        id: "toggle-sidebar",
        label: sidebarCollapsed ? "Show sidebar" : "Hide sidebar",
        group: "View",
        run: () => {
          setPaletteOpen(false);
          setSidebarCollapsed((prev) => !prev);
        },
      },
      ...desktopActions,
      ...(activeConversation !== null
        ? [
            {
              id: "toggle-read",
              label:
                activeConversation.isUnread || activeConversation.unreadCount > 0
                  ? "Mark read"
                  : "Mark unread",
              group: `This ${conversationNoun(activeConversation)}`,
              run: () => {
                setPaletteOpen(false);
                void toggleRead();
              },
            },
            {
              id: "toggle-favorite",
              label: activeConversation.favorite ? "Remove favorite" : "Favorite",
              group: `This ${conversationNoun(activeConversation)}`,
              run: () => {
                setPaletteOpen(false);
                void toggleFavorite();
              },
            },
            {
              id: "toggle-muted",
              label: activeConversation.muted ? "Unmute conversation" : "Mute conversation",
              group: "Current chat",
              run: () => {
                setPaletteOpen(false);
                void toggleMuted();
              },
            },
            {
              id: "toggle-saved",
              label: activeConversation.saved ? "Remove from Saved" : "Save",
              group: `This ${conversationNoun(activeConversation)}`,
              run: () => {
                setPaletteOpen(false);
                void toggleSaved();
              },
            },
            {
              id: "snooze",
              label: activeConversation.snoozedUntil ? "Change snooze" : "Snooze",
              group: `This ${conversationNoun(activeConversation)}`,
              run: () => {
                setPaletteOpen(false);
                setSnoozeOpen(true);
              },
            },
          ]
        : []),
      ...SETTABLE_AVAILABILITY.filter((option) => option.value !== selfAvailability).map(
        (option) => ({
          id: `status:${option.value}`,
          label: `Set status to ${option.label}`,
          group: "Status",
          keywords: "presence availability",
          run: () => {
            setPaletteOpen(false);
            void handleSetAvailability(option.value);
          },
        }),
      ),
      ...accounts
        .filter((account) => !account.active)
        .map((account) => ({
          id: `account:${account.tenantId}`,
          label: `Switch to ${account.tenantName ?? account.displayName}`,
          detail: account.upn,
          group: "Accounts",
          keywords: "tenant workspace organisation",
          run: () => {
            setPaletteOpen(false);
            void handleSwitchAccount(account.tenantId);
          },
        })),
    ];
  }, [
    accounts,
    activeConversation,
    appUpdate,
    cliTool,
    cliToolError,
    launchAtLogin,
    launchAtLoginError,
    handleSetAvailability,
    handleSwitchAccount,
    place,
    refreshSnapshot,
    selfAvailability,
    sidebarCollapsed,
    toggleFavorite,
    toggleMuted,
    toggleRead,
    toggleSaved,
  ]);

  if (error !== null && status === null) {
    return (
      <div className="flex h-full flex-col items-start justify-center gap-1 bg-ground px-reader pb-24">
        <h1 className="text-title text-fg">Can’t reach Teamdust</h1>
        <p className="max-w-[60ch] text-ui text-secondary">
          The local Teamdust server isn’t answering. Try again, or quit and reopen the app.
        </p>
        <p className="line-clamp-2 max-w-[60ch] select-text text-meta text-muted">{error}</p>
        <Button tone="soft" className="mt-3" onClick={() => void refreshSnapshot()}>
          Try again
        </Button>
      </div>
    );
  }

  if (status === null) {
    return <div className="app-drag h-full w-full bg-ground" />;
  }

  const isDesktop = window.teamdustDesktop !== undefined;
  const engineNeedsUser = status.state === "needsTeams" || status.state === "error";
  let notice: string | null = null;
  if (engineNeedsUser) {
    notice = status.detail ?? "Sign in to Microsoft Teams on this Mac, then try again.";
  } else if (error !== null) {
    notice = "Couldn’t refresh from Teams. What you see may be out of date.";
  }

  const showListPane =
    place === "chats" || place === "unread" || place === "saved" || place === "snoozed";
  let listHeading = "Chats";
  let listEmptyText = KIND_EMPTY_TEXT[kindFilter];
  if (place === "unread") {
    listHeading = "Unread";
    listEmptyText = "Nothing unread.";
  } else if (place === "saved") {
    listHeading = "Saved";
    listEmptyText = "Nothing saved.";
  } else if (place === "snoozed") {
    listHeading = "Snoozed";
    listEmptyText = "Nothing snoozed.";
  }
  if (searchActive && searchQuery.trim().length > 0) {
    listEmptyText = `No chats match “${searchQuery.trim()}”.`;
  }

  let mainPane: React.ReactNode;
  if (activeCall !== null && !callMinimized) {
    mainPane = (
      <CallStage
        call={activeCall}
        localStream={localCallStream}
        remoteTracks={remoteCallTracks}
        stats={callStats}
        onMinimize={() => setCallMinimized(true)}
        onToggleMute={handleToggleCallMute}
        onToggleCamera={handleToggleCallCamera}
        onToggleScreenShare={handleToggleCallScreenShare}
        onSelectPreset={handleSelectCallPreset}
        onLeave={handleLeaveCall}
      />
    );
  } else if (showFtsSearchPane) {
    mainPane = (
      <SearchPane
        query={searchQuery}
        results={searchResults}
        searching={searching}
        onOpenConversation={openConversation}
      />
    );
  } else if (place === "activity") {
    mainPane = (
      <ActivityPane
        items={activity}
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={() => setSidebarCollapsed((c) => !c)}
        onOpenConversation={openConversation}
      />
    );
  } else if (place === "calendar") {
    mainPane = (
      <CalendarPane
        events={calendar}
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={() => setSidebarCollapsed((c) => !c)}
        onRsvp={handleRsvp}
        onOpenMeetingChat={openConversation}
        onJoinMeeting={(event) => {
          if (!event.joinUrl) return;
          setCallJoinError(null);
          setCallLaunchTarget({
            kind: "meeting",
            title: event.subject,
            joinUrl: event.joinUrl,
            ...(event.conversationId ? { conversationId: event.conversationId } : {}),
          });
        }}
      />
    );
  } else {
    mainPane = (
      <ThreadPane
        tenantId={activeTenantId}
        selfMri={activeAccount?.skypeId ?? null}
        conversation={activeConversation}
        activeAccount={activeAccount}
        activeAccountColor={activeAccountColor}
        messages={messages}
        hasMoreMessages={hasMoreMessages}
        loadingOlderMessages={loadingOlderMessages}
        typingUsers={activeConversation ? (typingByConversation[activeConversation.id] ?? []) : []}
        threadRoot={threadRoot}
        threadReplies={threadReplies}
        presenceByMri={presenceByMri}
        replyTo={replyTo}
        showSidebarToggle={sidebarCollapsed && !showListPane}
        onToggleSidebar={() => setSidebarCollapsed((c) => !c)}
        onLoadOlderMessages={() => void loadOlderMessages()}
        onSetReplyTo={setReplyTo}
        onOpenThread={setThreadRoot}
        onOpenForward={setForwardTarget}
        onSendMessage={handleSendMessage}
        onSendAttachment={handleSendAttachment}
        onEditMessage={handleEditMessage}
        onDeleteMessage={handleDeleteMessage}
        onToggleReaction={handleToggleReaction}
        onTogglePin={handleTogglePin}
        onToggleBookmark={(messageId, bookmarked) =>
          activeConversation !== null
            ? handleToggleBookmark(activeConversation.id, messageId, bookmarked)
            : Promise.resolve()
        }
        onToggleRead={() => void toggleRead()}
        onToggleFavorite={() => void toggleFavorite()}
        onToggleMuted={() => void toggleMuted()}
        onToggleSaved={() => void toggleSaved()}
        onOpenSnooze={() => setSnoozeOpen(true)}
        onStartCall={({ peerMri, peerDisplayName, conversationId, audioOnly }) => {
          setCallJoinError(null);
          setCallLaunchTarget({
            kind: "oneToOne",
            title: peerDisplayName,
            peerMri,
            peerDisplayName,
            conversationId,
            defaultAudioOnly: audioOnly,
          });
        }}
        onTyping={handleTyping}
      />
    );
  }

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-ground">
      {activeCall !== null ? <CallAudioSinks remoteTracks={remoteCallTracks} /> : null}
      {activeCall !== null && callMinimized ? (
        <CallMiniBar
          call={activeCall}
          stats={callStats}
          onExpand={() => setCallMinimized(false)}
          onToggleMute={handleToggleCallMute}
          onLeave={handleLeaveCall}
        />
      ) : null}
      {notice !== null ? (
        <div
          role="status"
          className={`app-drag flex h-10 shrink-0 items-center gap-3 border-b border-hairline pr-3 text-label text-fg-read ${
            isDesktop ? "pl-22" : "pl-5"
          }`}
        >
          <span className="min-w-0 flex-1 truncate" title={error ?? undefined}>
            {notice}
          </span>
          <Button tone="plain" size="small" onClick={() => void refreshSnapshot()}>
            Try again
          </Button>
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {sidebarCollapsed ? null : (
          <NavRail
            place={place}
            activeChannelId={place === "channel" ? (selected?.conversationId ?? null) : null}
            counts={counts}
            teams={teams}
            accounts={accounts}
            selfAvailability={selfAvailability}
            appUpdate={appUpdate}
            onInstallUpdate={() => {
              void window.teamdustDesktop?.installAppUpdate();
            }}
            onToggleSidebar={() => setSidebarCollapsed(true)}
            onSelectPlace={(nextPlace) => {
              setPlace(nextPlace);
              setSearchActive(false);
              setSearchQuery("");
              setThreadRoot(null);
              setReplyTo(null);
              if (nextPlace === "chats" && activeConversation?.kind === "channel") {
                const firstChat = conversations.find((c) => c.kind !== "channel");
                if (firstChat) {
                  selectConversation({
                    tenantId: firstChat.tenantId,
                    conversationId: firstChat.id,
                  });
                }
              }
            }}
            onSelectChannel={(channelId) => {
              setSearchActive(false);
              setSearchQuery("");
              selectConversationById(channelId, "channel");
            }}
            onSwitchAccount={(tenantId) => void handleSwitchAccount(tenantId)}
            onSetAvailability={(avail) => void handleSetAvailability(avail)}
          />
        )}

        {showListPane ? (
          <ConversationList
            heading={listHeading}
            emptyText={listEmptyText}
            conversations={visibleConversations}
            bookmarkedMessages={bookmarkedMessages}
            draftConversationIds={draftConversationIds}
            selected={selected}
            presenceByMri={presenceByMri}
            typingByConversation={typingByConversation}
            sidebarCollapsed={sidebarCollapsed}
            showKindFilter={place === "chats"}
            kindFilter={kindFilter}
            showSavedTabs={place === "saved"}
            savedTab={savedTab}
            onSavedTabChange={setSavedTab}
            onRemoveBookmark={(convId, msgId) => void handleToggleBookmark(convId, msgId, false)}
            searchActive={searchActive}
            searchQuery={searchQuery}
            onToggleSidebar={() => setSidebarCollapsed(false)}
            onKindFilterChange={setKindFilter}
            onSearchActiveChange={setSearchActive}
            onSearchQueryChange={setSearchQuery}
            onSelect={openConversation}
            onNewChat={() => setNewChatOpen(true)}
          />
        ) : null}

        {mainPane}
      </div>

      {paletteOpen ? (
        <CommandPalette
          onClose={() => setPaletteOpen(false)}
          conversations={conversations}
          themeState={themeState}
          localConnections={localConnections}
          actions={paletteActions}
          onSelectPlace={(nextPlace) => {
            setPlace(nextPlace);
            setSearchActive(false);
            setSearchQuery("");
          }}
          onSelectConversation={openConversation}
          onSelectTheme={(id) => void handleSelectTheme(id)}
          onSetAppearance={(mode) => void handleSetAppearance(mode)}
          onCreateConnection={handleCreateConnection}
          onRevokeConnection={handleRevokeConnection}
          onOpenShortcuts={() => setShortcutsOpen(true)}
        />
      ) : null}

      {newChatOpen ? (
        <NewChatModal
          onClose={() => setNewChatOpen(false)}
          onSearchPeople={handleSearchPeople}
          onCreateChat={handleCreateChat}
        />
      ) : null}

      {forwardTarget !== null ? (
        <ForwardMessageModal
          key={forwardTarget.id}
          message={forwardTarget}
          conversations={conversations}
          onClose={() => setForwardTarget(null)}
          onForward={handleForwardMessage}
        />
      ) : null}

      <SnoozeModal
        open={snoozeOpen}
        currentlySnoozed={Boolean(activeConversation?.snoozedUntil)}
        onClose={() => setSnoozeOpen(false)}
        onSelectUntil={(until) => void snoozeActive(until)}
      />

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      <CallPreJoinModal
        target={callLaunchTarget}
        joining={callJoining}
        error={callJoinError}
        onClose={() => {
          if (!callJoining) setCallLaunchTarget(null);
        }}
        onJoin={handleConfirmJoinCall}
      />
    </div>
  );
}
