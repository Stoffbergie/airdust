import type { CallPersonView } from "@airdust/contracts";

import type { SharedThing } from "../../window/desktopHost.ts";
import type { CallDeviceKind, CallRequest, ShownPicture } from "./connection/CallConnection.ts";
import type { OwnPictureView } from "./connection/OwnPicture.ts";
import type { LobbyCall } from "./lobby/callLobby.ts";
import type { MediaProblem } from "./lobby/useMediaInput.ts";

/** The call Airdust itself is in. */
export interface LiveCall {
  readonly lobby: LobbyCall;
  readonly request: CallRequest;
  /** `waiting` is until someone in the meeting lets this side in. */
  readonly status: "joining" | "waiting" | "joined" | "reconnecting" | "failed";
  readonly problem?: string | undefined;
  /** Whom the reader tried to call while in this call, which has to end first. */
  readonly nextCallee?: string | undefined;
  readonly joinedAtMs?: number | undefined;
  readonly isRecorded: boolean;
  readonly people: ReadonlyArray<CallPersonView>;
  readonly pictures: ReadonlyArray<ShownPicture>;
  readonly isMicrophoneOn: boolean;
  /** Why the microphone did not come on. */
  readonly microphoneProblem?: MediaProblem | undefined;
  readonly camera: OwnPictureView;
  readonly screen: OwnPictureView;
  /** What was last chosen to share. */
  readonly sharedThing?: SharedThing;
  /** The last change to another device in this call. */
  readonly latestChoice?: DeviceChoice | undefined;
}

/** Another device to use, and why that did not work. */
export interface DeviceChoice {
  readonly kind: CallDeviceKind;
  readonly deviceId: string;
  readonly problem?: MediaProblem;
}

/** Whether someone is not the reader, on this or another device. */
export function isSomeoneElse({ isSelf, isOtherDevice }: CallPersonView): boolean {
  return !isSelf && !isOtherDevice;
}

/** Whether someone is called who has not come yet. */
export function isRinging({ request, status, people }: LiveCall): boolean {
  if (request.callee === undefined || status !== "joining") return false;
  return !people.some(isSomeoneElse);
}

/** Whether a screen of someone else, or of another own device, is shared. */
export function isOtherSharing({ isSelf, isSharing }: CallPersonView): boolean {
  return !isSelf && isSharing;
}
