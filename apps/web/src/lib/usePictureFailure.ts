import { useEffect, useState } from "react";

/** Whether a picture could not be loaded. It is tried again once there is a connection. */
export function usePictureFailure(pictureKey: string | undefined) {
  const [failedKey, setFailedKey] = useState<string>();
  useEffect(() => {
    const retry = () => setFailedKey(undefined);
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, []);
  return {
    hasFailed: pictureKey !== undefined && failedKey === pictureKey,
    onError: () => setFailedKey(pictureKey),
  };
}
