import { useEffect, useState } from "react";

const BACK_ONLINE_EVENT = "airdust:back-online";

/** Has pictures that could not be loaded tried again once Airdust may use the network again. */
export function useFailedPicturesAfterOffline(isOffline: boolean): void {
  useEffect(() => {
    if (!isOffline) window.dispatchEvent(new Event(BACK_ONLINE_EVENT));
  }, [isOffline]);
}

/** Whether a picture could not be loaded. It is tried again once there is a connection. */
export function usePictureFailure(pictureKey: string | undefined) {
  const [failedKey, setFailedKey] = useState<string>();
  useEffect(() => {
    const retry = () => setFailedKey(undefined);
    window.addEventListener("online", retry);
    window.addEventListener(BACK_ONLINE_EVENT, retry);
    return () => {
      window.removeEventListener("online", retry);
      window.removeEventListener(BACK_ONLINE_EVENT, retry);
    };
  }, []);
  return {
    hasFailed: pictureKey !== undefined && failedKey === pictureKey,
    onError: () => setFailedKey(pictureKey),
  };
}
