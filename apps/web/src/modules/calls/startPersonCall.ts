import type { ChatPersonView } from "@airdust/contracts";

import { openDesktopCall } from "../../window/desktopHost.ts";
import type { CallDeviceChoice } from "./connection/CallConnection.ts";
import { callPerson } from "./liveCall.ts";

const VOICE_ONLY: CallDeviceChoice = {
  isMicrophoneOn: true,
  microphoneId: undefined,
  isCameraOn: false,
  cameraId: undefined,
  speakerId: undefined,
};

/** Whom to call: what is known about them, and the name and picture they are shown with. */
interface PersonToCall {
  readonly person: Pick<ChatPersonView, "id" | "callUrl" | "callAccountId" | "callSignIn">;
  readonly name: string;
  readonly avatarUrl?: string | undefined;
}

/** Calls someone in Airdust, or in the window for huddles when that is where their calls are. */
export function startPersonCall({ person, name, avatarUrl }: PersonToCall): void {
  const { id, callUrl, callAccountId, callSignIn = "" } = person;
  if (callUrl === undefined) return;
  if (callAccountId === undefined) {
    void openDesktopCall(callUrl, callSignIn);
    return;
  }
  const callee = { id, displayName: name, avatarUrl };
  callPerson({ accountId: callAccountId, joinUrl: callUrl, callee, ...VOICE_ONLY }, name);
}
