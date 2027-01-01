import { useEffect, useState } from "react";

const BACK_ONLINE_EVENT = "airdust:back-online";

/** Has pictures that could not be loaded tried again once Airdust may use the network again. */
export function useFailedPicturesAfterOffline(isOffline: boolean): void {
  useEffect(() => {
    if (!isOffline) window.dispatchEvent(new Event(BACK_ONLINE_EVENT));
  }, [isOffline]);
}

/** Tells when there is a connection again, until the returned function is called. */
export function onBackOnline(run: () => void): () => void {
  window.addEventListener("online", run);
  window.addEventListener(BACK_ONLINE_EVENT, run);
  return () => {
    window.removeEventListener("online", run);
    window.removeEventListener(BACK_ONLINE_EVENT, run);
  };
}

/** Whether a picture could not be loaded. It is tried again once there is a connection. */
export function usePictureFailure(pictureKey: string | undefined) {
  const [failedKey, setFailedKey] = useState<string>();
  useEffect(() => onBackOnline(() => setFailedKey(undefined)), []);
  return {
    hasFailed: pictureKey !== undefined && failedKey === pictureKey,
    onError: () => setFailedKey(pictureKey),
  };
}
