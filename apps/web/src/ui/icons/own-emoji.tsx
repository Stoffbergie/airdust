import { useEffect, useState } from "react";

import { ownEmojiUrl } from "../../modules/emoji/ownEmoji.ts";

/** The picture of an emoji a workspace made itself, or its name while the picture is missing. */
export function OwnEmoji(props: {
  readonly accountId: string | undefined;
  readonly name: string;
  readonly version?: string | undefined;
  readonly className: string;
  readonly alt?: string | undefined;
  readonly title?: string | undefined;
  readonly fallbackClassName?: string | undefined;
}) {
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const retry = () => setAttempt((count) => count + 1);
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, []);
  const src = ownEmojiUrl(props.accountId, props.name, props.version);
  const key = `${src}#${String(attempt)}`;
  if (failedKey === key) {
    return (
      <span
        title={props.title ?? props.name}
        className={props.fallbackClassName ?? "max-w-full truncate text-[11px] text-ink-muted"}
      >
        {props.name}
      </span>
    );
  }
  return (
    <img
      key={attempt}
      src={src}
      alt={props.alt ?? ""}
      title={props.title}
      loading="lazy"
      onError={() => setFailedKey(key)}
      className={`object-contain ${props.className}`}
    />
  );
}
