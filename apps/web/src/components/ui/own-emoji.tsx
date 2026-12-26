import { useEffect, useState } from "react";

import { ownEmojiUrl } from "../../lib/ownEmoji.ts";

/** The picture of an emoji a workspace made itself, or its name while the picture is missing. */
export function OwnEmoji(props: {
  readonly accountId: string | undefined;
  readonly name: string;
  readonly className: string;
}) {
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const retry = () => setAttempt((count) => count + 1);
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, []);
  const src = ownEmojiUrl(props.accountId, props.name);
  const key = `${src}#${String(attempt)}`;
  if (failedKey === key) {
    return <span className="max-w-full truncate text-[11px] text-ink-muted">{props.name}</span>;
  }
  return (
    <img
      key={attempt}
      src={src}
      alt=""
      loading="lazy"
      onError={() => setFailedKey(key)}
      className={`object-contain ${props.className}`}
    />
  );
}
