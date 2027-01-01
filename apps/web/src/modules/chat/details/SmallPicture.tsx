import { type ReactNode, useEffect, useState } from "react";

import { toFileUrl } from "../messages/messageFiles.ts";

/** The small picture of a file, or what stands for it. One that failed is tried again once online. */
export function SmallPicture(props: {
  readonly messageId: string;
  readonly fileId: string;
  readonly fallback: ReactNode;
  readonly className?: string;
}) {
  const [isFailed, setIsFailed] = useState(false);
  useEffect(() => {
    const retry = () => setIsFailed(false);
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, []);
  if (isFailed) return props.fallback;
  return (
    <img
      src={toFileUrl(props.messageId, props.fileId, "preview")}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setIsFailed(true)}
      className={`size-full object-cover ${props.className ?? ""}`}
    />
  );
}
