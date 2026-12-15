import type {
  Account,
  ActivityItem,
  CalendarEvent,
  CallQualityPreset,
  CallSnapshot,
  Conversation,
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
import { ConversationList, type ChatKindFilter } from "./components/ConversationList.tsx";
import { NewChatModal, ShortcutsModal, SnoozeModal } from "./components/Modals.tsx";
import { NavRail, type Place } from "./components/NavRail.tsx";
import { SearchPane } from "./components/SearchPane.tsx";
import { ThreadPane } from "./components/ThreadPane.tsx";
import { Button } from "./components/ui/button.tsx";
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

const EMPTY_COUNTS: ScopeCounts = {
  unreadChats: 0,
  unreadChannels: 0,
  unreadActivity: 0,
  savedCount: 0,
  snoozedCount: 0,
  upcomingMeetingsToday: 0,
};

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
          themeState,
          connections,
        };
      }
      const [counts, conversations, teams, calendar, activity, presence] = yield* Effect.all(
        [
          rpc["counts.get"](),
          rpc["conversations.list"]({}),
          rpc["teams.list"]({}),
          rpc["calendar.list"]({}),
          rpc["activity.list"]({}),
          rpc["presence.get"]({ mris: [] }),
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
  const [themeState, setThemeState] = useState<ThemeState | null>(null);
  const [localConnections, setLocalConnections] = useState<ReadonlyArray<LocalConnection>>([]);

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [place, setPlace] = useState<Place>("chats");
  const [kindFilter, setKindFilter] = useState<ChatKindFilter>("all");
  const [searchActive, setSearchActive] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<ReadonlyArray<SearchResult>>([]);
  const [searching, setSearching] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ReadonlyArray<Message>>([]);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [threadRoot, setThreadRoot] = useState<Message | null>(null);
  const [threadReplies, setThreadReplies] = useState<ReadonlyArray<Message>>([]);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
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

  const selectedIdRef = useRef<string | null>(null);
  const threadRootRef = useRef<Message | null>(null);
  const refreshInFlightRef = useRef(false);
  const refreshPendingRef = useRef(false);
  const refreshSeqRef = useRef(0);
  const latestAppliedSeqRef = useRef(0);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    threadRootRef.current = threadRoot;
  }, [threadRoot]);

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
      setThemeState(data.themeState);
      setLocalConnections(data.connections);
      applyThemeState(data.themeState);
      setSelectedId((prev) => {
        if (prev !== null && data.conversations.some((c) => c.id === prev)) return prev;
        return (
          data.conversations.find((c) => c.kind !== "channel")?.id ??
          data.conversations[0]?.id ??
          null
        );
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

  const loadMessagesFor = useCallback(async (conversationId: string) => {
    const result = await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        return yield* rpc["messages.list"]({ conversationId });
      }),
    );
    if (Exit.isSuccess(result) && selectedIdRef.current === conversationId) {
      setMessages(result.value);
    }
  }, []);

  const loadThreadReplies = useCallback(async (conversationId: string, rootId: string) => {
    const result = await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        return yield* rpc["messages.list"]({ conversationId, rootMessageId: rootId });
      }),
    );
    if (Exit.isSuccess(result) && threadRootRef.current?.id === rootId) {
      setThreadReplies(result.value);
    }
  }, []);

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
    const controller = new AbortController();
    void runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        yield* Stream.runForEach(rpc["changes.subscribe"](), (change) =>
          Effect.sync(() => {
            void refreshSnapshot().then((data) => {
              if (
                change._tag === "MessagesUpdated" &&
                data !== null &&
                (document.hidden || !document.hasFocus())
              ) {
                const conv = data.conversations.find((c) => c.id === change.conversationId);
                if (conv && !conv.muted) {
                  window.teamdustDesktop?.showNotification({
                    title: conv.title,
                    body: conv.lastMessageText || "New message",
                    conversationId: conv.id,
                  });
                }
              }
            });
            if (
              change._tag === "MessagesUpdated" &&
              selectedIdRef.current === change.conversationId
            ) {
              void loadMessagesFor(change.conversationId);
              if (threadRootRef.current !== null) {
                void loadThreadReplies(change.conversationId, threadRootRef.current.id);
              }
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
    if (selectedId === null) return;
    void loadMessagesFor(selectedId);
  }, [loadMessagesFor, selectedId]);

  useEffect(() => {
    if (selectedId === null || threadRoot === null) return;
    void loadThreadReplies(selectedId, threadRoot.id);
  }, [loadThreadReplies, selectedId, threadRoot]);

  useEffect(() => {
    const unsubscribe = window.teamdustDesktop?.onNotificationClick((conversationId) => {
      setPlace("chats");
      setSelectedId(conversationId);
    });
    return () => {
      unsubscribe?.();
    };
  }, []);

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

  const activeConversation = conversations.find((c) => c.id === selectedId) ?? null;

  const openConversation = useCallback(
    (conversationId: string) => {
      const target = conversations.find((c) => c.id === conversationId);
      setSearchActive(false);
      setSearchQuery("");
      if (target?.kind === "channel") {
        setPlace("channel");
      } else if (place === "activity" || place === "calendar") {
        setPlace("chats");
      }
      setSelectedId(conversationId);
      setReplyTo(null);
      setThreadRoot(null);
    },
    [conversations, place],
  );

  const toggleRead = useCallback(async () => {
    if (activeConversation === null) return;
    await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        yield* rpc["conversations.markRead"]({
          conversationId: activeConversation.id,
          read: activeConversation.isUnread || activeConversation.unreadCount > 0,
        });
      }),
    );
    void refreshSnapshot();
  }, [activeConversation, refreshSnapshot]);

  const toggleFavorite = useCallback(async () => {
    if (activeConversation === null) return;
    await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        yield* rpc["conversations.setFavorite"]({
          conversationId: activeConversation.id,
          favorite: !activeConversation.favorite,
        });
      }),
    );
    void refreshSnapshot();
  }, [activeConversation, refreshSnapshot]);

  const toggleSaved = useCallback(async () => {
    if (activeConversation === null) return;
    await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        yield* rpc["conversations.setSaved"]({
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
        else if (snoozeOpen) setSnoozeOpen(false);
        else if (shortcutsOpen) setShortcutsOpen(false);
        else if (searchActive) {
          setSearchActive(false);
          setSearchQuery("");
        } else if (threadRoot !== null) setThreadRoot(null);
        else if (replyTo !== null) setReplyTo(null);
        return;
      }
      if (paletteOpen || newChatOpen || snoozeOpen || shortcutsOpen) return;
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
        const currentIdx = visibleConversations.findIndex((c) => c.id === selectedId);
        const delta = event.key === "j" ? 1 : -1;
        const nextIdx =
          currentIdx === -1
            ? 0
            : Math.max(0, Math.min(visibleConversations.length - 1, currentIdx + delta));
        const target = visibleConversations[nextIdx];
        if (target) {
          setSelectedId(target.id);
          setReplyTo(null);
          setThreadRoot(null);
        }
      } else if (event.key === "u") {
        event.preventDefault();
        void toggleRead();
      } else if (event.key === "f") {
        event.preventDefault();
        void toggleFavorite();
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
    messages,
    newChatOpen,
    paletteOpen,
    place,
    replyTo,
    searchActive,
    selectedId,
    shortcutsOpen,
    snoozeOpen,
    threadRoot,
    toggleFavorite,
    toggleRead,
    toggleSaved,
    visibleConversations,
  ]);

  const handleSendMessage = async (payload: {
    readonly html: string;
    readonly mentions: ReadonlyArray<MessageMention>;
    readonly rootMessageId?: string | undefined;
  }): Promise<boolean> => {
    if (selectedId === null) return false;
    const convId = selectedId;
    const result = await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        return yield* rpc["messages.send"]({
          conversationId: convId,
          content: payload.html,
          format: "html",
          ...(payload.rootMessageId ? { rootMessageId: payload.rootMessageId } : {}),
          ...(replyTo !== null && !payload.rootMessageId ? { replyToMessageId: replyTo.id } : {}),
          ...(payload.mentions.length > 0 ? { mentions: [...payload.mentions] } : {}),
        });
      }),
    );
    if (Exit.isFailure(result)) return false;
    void loadMessagesFor(convId);
    if (payload.rootMessageId) {
      void loadThreadReplies(convId, payload.rootMessageId);
    }
    void refreshSnapshot();
    return true;
  };

  const handleSendAttachment = async (file: {
    readonly fileName: string;
    readonly mimeType: string;
    readonly dataBase64: string;
  }): Promise<boolean> => {
    if (selectedId === null) return false;
    const convId = selectedId;
    const result = await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        return yield* rpc["messages.sendAttachment"]({
          conversationId: convId,
          fileName: file.fileName,
          mimeType: file.mimeType,
          dataBase64: file.dataBase64,
        });
      }),
    );
    if (Exit.isFailure(result)) return false;
    void loadMessagesFor(convId);
    void refreshSnapshot();
    return true;
  };

  const handleEditMessage = async (messageId: string, content: string): Promise<boolean> => {
    if (selectedId === null) return false;
    const convId = selectedId;
    const result = await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        return yield* rpc["messages.edit"]({
          conversationId: convId,
          messageId,
          content,
        });
      }),
    );
    if (Exit.isFailure(result)) return false;
    void loadMessagesFor(convId);
    return true;
  };

  const handleDeleteMessage = async (messageId: string): Promise<void> => {
    if (selectedId === null) return;
    const convId = selectedId;
    await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        yield* rpc["messages.delete"]({ conversationId: convId, messageId });
      }),
    );
    void loadMessagesFor(convId);
  };

  const handleToggleReaction = async (
    messageId: string,
    reactionKey: string,
    currentlyReacted: boolean,
  ): Promise<void> => {
    if (selectedId === null) return;
    const convId = selectedId;
    await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        yield* rpc["messages.react"]({
          conversationId: convId,
          messageId,
          reactionKey,
          action: currentlyReacted ? "remove" : "add",
        });
      }),
    );
    void loadMessagesFor(convId);
  };

  const handleSwitchAccount = async (tenantId: string) => {
    await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        yield* rpc["accounts.switch"]({ tenantId });
      }),
    );
    setSelectedId(null);
    setThreadRoot(null);
    setReplyTo(null);
    void refreshSnapshot();
  };

  const handleSetAvailability = async (availability: SettableAvailability) => {
    await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        yield* rpc["presence.set"]({ availability });
      }),
    );
    void refreshSnapshot();
  };

  const handleRsvp = async (eventId: string, action: MeetingRsvpAction) => {
    await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        yield* rpc["calendar.rsvp"]({ eventId, action });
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
    const result = await runTeamdust(
      Effect.gen(function* () {
        const rpc = yield* TeamdustClient;
        return yield* rpc["conversations.create"]({
          memberMris: [...payload.memberMris],
          ...(payload.topic ? { topic: payload.topic } : {}),
          ...(payload.initialMessage ? { initialMessage: payload.initialMessage } : {}),
        });
      }),
    );
    if (Exit.isFailure(result)) return false;
    setPlace("chats");
    setSelectedId(result.value.id);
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

  const paletteActions = useMemo<ReadonlyArray<PaletteAction>>(
    () => [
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
        keywords: "find fts5 query",
        run: () => {
          setPaletteOpen(false);
          if (place === "activity" || place === "calendar" || place === "channel") {
            setPlace("chats");
          }
          setSearchActive(true);
        },
      },
      {
        id: "sync-now",
        label: "Sync workspace now",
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
      ...(activeConversation !== null
        ? [
            {
              id: "toggle-read",
              label: activeConversation.isUnread
                ? "Mark conversation read"
                : "Mark conversation unread",
              group: "Current chat",
              run: () => {
                setPaletteOpen(false);
                void toggleRead();
              },
            },
            {
              id: "toggle-favorite",
              label: activeConversation.favorite
                ? "Unfavorite conversation"
                : "Favorite conversation",
              group: "Current chat",
              run: () => {
                setPaletteOpen(false);
                void toggleFavorite();
              },
            },
            {
              id: "toggle-saved",
              label: activeConversation.saved ? "Remove from Saved" : "Save conversation",
              group: "Current chat",
              run: () => {
                setPaletteOpen(false);
                void toggleSaved();
              },
            },
            {
              id: "snooze",
              label: "Snooze conversation",
              group: "Current chat",
              run: () => {
                setPaletteOpen(false);
                setSnoozeOpen(true);
              },
            },
          ]
        : []),
    ],
    [
      activeConversation,
      place,
      refreshSnapshot,
      sidebarCollapsed,
      toggleFavorite,
      toggleRead,
      toggleSaved,
    ],
  );

  if (error !== null && status === null) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-ground p-8 text-center">
        <p className="text-title text-fg">Unable to reach Teamdust</p>
        <p className="max-w-md text-ui text-secondary">{error}</p>
        <Button tone="soft" onClick={() => void refreshSnapshot()}>
          Retry
        </Button>
      </div>
    );
  }

  const showListPane =
    place === "chats" || place === "unread" || place === "saved" || place === "snoozed";
  let listHeading = "Chats";
  if (place === "unread") listHeading = "Unread";
  else if (place === "saved") listHeading = "Saved";
  else if (place === "snoozed") listHeading = "Snoozed";

  const showFtsSearchPane = searchActive && searchQuery.trim().length > 0;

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
        onOpenPalette={() => setPaletteOpen(true)}
        onOpenConversation={openConversation}
      />
    );
  } else if (place === "calendar") {
    mainPane = (
      <CalendarPane
        events={calendar}
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={() => setSidebarCollapsed((c) => !c)}
        onOpenPalette={() => setPaletteOpen(true)}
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
        conversation={activeConversation}
        messages={messages}
        threadRoot={threadRoot}
        threadReplies={threadReplies}
        presenceByMri={presenceByMri}
        replyTo={replyTo}
        showSidebarToggle={sidebarCollapsed && !showListPane}
        onToggleSidebar={() => setSidebarCollapsed((c) => !c)}
        onOpenPalette={() => setPaletteOpen(true)}
        onSetReplyTo={setReplyTo}
        onOpenThread={setThreadRoot}
        onSendMessage={handleSendMessage}
        onSendAttachment={handleSendAttachment}
        onEditMessage={handleEditMessage}
        onDeleteMessage={handleDeleteMessage}
        onToggleReaction={handleToggleReaction}
        onToggleRead={() => void toggleRead()}
        onToggleFavorite={() => void toggleFavorite()}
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
      {error !== null ? (
        <div className="flex items-center justify-between border-b border-hairline bg-soft px-4 py-2 text-label text-danger">
          <span className="truncate">Sync refresh failed: {error}</span>
          <Button
            tone="plain"
            onClick={() => void refreshSnapshot()}
            className="h-header-button px-2.5 text-label"
          >
            Retry
          </Button>
        </div>
      ) : null}

      {status !== null && (status.state === "needsTeams" || status.state === "error") ? (
        <div className="flex items-center justify-between border-b border-hairline bg-soft px-4 py-2 text-label text-fg">
          <span>{status.detail ?? "Microsoft Teams 2 needs to be signed in on this Mac."}</span>
          <Button
            tone="plain"
            onClick={() => void refreshSnapshot()}
            className="h-header-button px-2.5 text-label"
          >
            Retry
          </Button>
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {sidebarCollapsed ? null : (
          <NavRail
            place={place}
            activeChannelId={place === "channel" ? selectedId : null}
            counts={counts}
            teams={teams}
            accounts={accounts}
            selfAvailability={selfAvailability}
            onToggleSidebar={() => setSidebarCollapsed(true)}
            onSelectPlace={(nextPlace) => {
              setPlace(nextPlace);
              setSearchActive(false);
              setSearchQuery("");
              setThreadRoot(null);
              setReplyTo(null);
              if (nextPlace === "chats" && activeConversation?.kind === "channel") {
                const firstChat = conversations.find((c) => c.kind !== "channel");
                if (firstChat) setSelectedId(firstChat.id);
              }
            }}
            onSelectChannel={(channelId) => {
              setPlace("channel");
              setSearchActive(false);
              setSearchQuery("");
              setSelectedId(channelId);
              setThreadRoot(null);
              setReplyTo(null);
            }}
            onSwitchAccount={(tenantId) => void handleSwitchAccount(tenantId)}
            onSetAvailability={(avail) => void handleSetAvailability(avail)}
          />
        )}

        {showListPane ? (
          <ConversationList
            heading={listHeading}
            conversations={visibleConversations}
            selectedId={selectedId}
            presenceByMri={presenceByMri}
            sidebarCollapsed={sidebarCollapsed}
            showKindFilter={place === "chats"}
            kindFilter={kindFilter}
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
