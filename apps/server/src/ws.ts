import * as Effect from "effect/Effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { RpcSerialization, RpcServer } from "effect/rpc";

import { TEAMDUST_METHODS, TeamdustRpcGroup } from "@teamdust/contracts";
import { SOCKET_PATH } from "@teamdust/shared/connectionUrl";

import { hasLaunchToken } from "./auth/launchToken.ts";
import * as ServerConfig from "./config.ts";
import { LocalActivity } from "./localAccess/LocalActivity.ts";
import { LocalConnections } from "./localAccess/LocalConnections.ts";
import { ServerActivity } from "./serverActivity.ts";
import { CallService } from "./teams/calling/CallService.ts";
import { TeamsService } from "./teams/TeamsService.ts";
import { Themes } from "./themes/ThemesLive.ts";

const layerHandlers = TeamdustRpcGroup.toLayer(
  Effect.gen(function* () {
    const teams = yield* TeamsService;
    const calls = yield* CallService;
    const themes = yield* Themes;
    const localConnections = yield* LocalConnections;
    const localActivity = yield* LocalActivity;
    return TeamdustRpcGroup.of({
      [TEAMDUST_METHODS.engineGetStatus]: () => teams.getStatus,
      [TEAMDUST_METHODS.engineSubscribeStatus]: () => teams.statusChanges,
      [TEAMDUST_METHODS.engineSyncNow]: () => teams.syncNow,
      [TEAMDUST_METHODS.engineReconnect]: () => teams.reconnectRealtime,
      [TEAMDUST_METHODS.accountsList]: () => teams.listAccounts,
      [TEAMDUST_METHODS.accountsSwitch]: (input) => teams.switchAccount(input),
      [TEAMDUST_METHODS.countsGet]: (input) => teams.getCounts(input),
      [TEAMDUST_METHODS.conversationsList]: (input) => teams.listConversations(input),
      [TEAMDUST_METHODS.conversationsGet]: (input) => teams.getConversation(input),
      [TEAMDUST_METHODS.conversationsCreate]: (input) => teams.createChat(input),
      [TEAMDUST_METHODS.conversationsMarkRead]: (input) => teams.markConversationRead(input),
      [TEAMDUST_METHODS.conversationsSetFavorite]: (input) => teams.setFavorite(input),
      [TEAMDUST_METHODS.conversationsSetMuted]: (input) => teams.setMuted(input),
      [TEAMDUST_METHODS.conversationsSetSaved]: (input) => teams.setSaved(input),
      [TEAMDUST_METHODS.conversationsSnooze]: (input) => teams.snoozeConversation(input),
      [TEAMDUST_METHODS.messagesList]: (input) => teams.listMessages(input),
      [TEAMDUST_METHODS.messagesSend]: (input) => teams.sendMessage(input),
      [TEAMDUST_METHODS.messagesSendTyping]: (input) => teams.sendTyping(input),
      [TEAMDUST_METHODS.messagesSendAttachment]: (input) => teams.sendAttachment(input),
      [TEAMDUST_METHODS.messagesForward]: (input) => teams.forwardMessage(input),
      [TEAMDUST_METHODS.messagesEdit]: (input) => teams.editMessage(input),
      [TEAMDUST_METHODS.messagesDelete]: (input) => teams.deleteMessage(input),
      [TEAMDUST_METHODS.messagesReact]: (input) => teams.reactMessage(input),
      [TEAMDUST_METHODS.messagesPin]: (input) => teams.pinMessage(input),
      [TEAMDUST_METHODS.messagesBookmark]: (input) => teams.bookmarkMessage(input),
      [TEAMDUST_METHODS.messagesListBookmarked]: (input) => teams.listBookmarkedMessages(input),
      [TEAMDUST_METHODS.messagesSearch]: (input) => teams.searchMessages(input),
      [TEAMDUST_METHODS.teamsList]: (input) => teams.listTeams(input),
      [TEAMDUST_METHODS.calendarList]: (input) => teams.listCalendar(input),
      [TEAMDUST_METHODS.calendarRsvp]: (input) => teams.rsvpMeeting(input),
      [TEAMDUST_METHODS.activityList]: (input) => teams.listActivity(input),
      [TEAMDUST_METHODS.activityMarkRead]: (input) => teams.markActivityRead(input),
      [TEAMDUST_METHODS.peopleSearch]: (input) => teams.searchPeople(input),
      [TEAMDUST_METHODS.presenceGet]: (input) => teams.getPresence(input),
      [TEAMDUST_METHODS.presenceSet]: (input) => teams.setAvailability(input),
      [TEAMDUST_METHODS.changesSubscribe]: () => teams.changes,
      [TEAMDUST_METHODS.themesList]: () => themes.state,
      [TEAMDUST_METHODS.themesSelect]: (input) => themes.select(input),
      [TEAMDUST_METHODS.themesSetAppearance]: (input) => themes.setAppearance(input),
      [TEAMDUST_METHODS.themesSubscribe]: () => themes.changes,
      [TEAMDUST_METHODS.localAccessList]: () => localConnections.list,
      [TEAMDUST_METHODS.localAccessCreate]: (input) => localConnections.create(input),
      [TEAMDUST_METHODS.localAccessUpdate]: (input) => localConnections.update(input),
      [TEAMDUST_METHODS.localAccessRevoke]: (input) => localConnections.revoke(input),
      [TEAMDUST_METHODS.localAccessActivity]: () => localActivity.list,
      [TEAMDUST_METHODS.callsGetState]: () => calls.getState,
      [TEAMDUST_METHODS.callsSubscribe]: (input) => calls.subscribe(input),
      [TEAMDUST_METHODS.callsPrepareMedia]: (input) => calls.prepareMedia(input),
      [TEAMDUST_METHODS.callsJoinMeeting]: (input) => calls.joinMeeting(input),
      [TEAMDUST_METHODS.callsStartOneToOne]: (input) => calls.startOneToOne(input),
      [TEAMDUST_METHODS.callsSendRenegotiationAnswer]: (input) =>
        calls.sendRenegotiationAnswer(input),
      [TEAMDUST_METHODS.callsSendRenegotiationOffer]: (input) =>
        calls.sendRenegotiationOffer(input),
      [TEAMDUST_METHODS.callsUpdateLocalState]: (input) => calls.updateLocalState(input),
      [TEAMDUST_METHODS.callsLeave]: (input) => calls.leave(input),
    });
  }),
);

const RPC_SERVER_OPTIONS = {
  disableTracing: true,
  disableFatalDefects: true,
} as const;

/** WebSocket RPC server gated by the per-launch token. */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const serverActivity = yield* ServerActivity;
    const { protocol, httpEffect } = yield* RpcServer.makeProtocolWithHttpEffectWebsocket;
    yield* RpcServer.make(TeamdustRpcGroup, RPC_SERVER_OPTIONS).pipe(
      Effect.provideService(RpcServer.Protocol, protocol),
      Effect.forkScoped,
    );
    return HttpRouter.add(
      "GET",
      SOCKET_PATH,
      serverActivity.track(
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const url = HttpServerRequest.toURL(request);
          if (Option.isNone(url) || !hasLaunchToken(url.value, Redacted.value(config.token))) {
            return HttpServerResponse.empty({ status: 401 });
          }
          return yield* httpEffect;
        }),
      ),
    );
  }),
).pipe(Layer.provide(layerHandlers), Layer.provide(RpcSerialization.layerJson));
