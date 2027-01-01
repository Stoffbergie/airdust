// @effect-diagnostics globalTimers:off
import { useEffect, useState } from "react";

import type { MailPerson } from "@airdust/contracts";
import { showAddress } from "@airdust/shared/mail/automaticMail";

import { AvatarBadge } from "../../../ui/icons/avatar-badge.tsx";

const COPIED_MS = 1_200;

/** Somebody a mail is from or to. Clicking copies the address when one is known. */
export function MailPersonRow({ person }: { readonly person: MailPerson }) {
  const [isCopied, setIsCopied] = useState(false);
  const email = person.email.trim();
  useEffect(() => {
    if (!isCopied) return;
    const timer = setTimeout(() => setIsCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [isCopied]);
  const shownEmail = showAddress(email);
  const name = person.isMe ? "You" : person.name;
  const content = (
    <>
      <AvatarBadge initials={person.initials} tint={person.isMe ? "e" : "b"} size="sm" />
      <span className="max-w-[65%] shrink-0 truncate font-medium text-ink">{name}</span>
      {email !== "" && (
        <span
          aria-live="polite"
          className="ml-auto min-w-0 truncate pl-2 text-[13px] text-ink-muted"
        >
          {isCopied ? "Copied" : shownEmail !== name && shownEmail}
        </span>
      )}
    </>
  );
  if (email === "") {
    return (
      <div className="flex w-full items-center gap-[9px] rounded-[8px] px-2 py-1 text-left">
        {content}
      </div>
    );
  }
  const copy = () => {
    void navigator.clipboard.writeText(email).then(
      () => setIsCopied(true),
      () => undefined,
    );
  };
  return (
    <button
      type="button"
      onClick={copy}
      title={`Copy ${email}`}
      className="flex w-full cursor-pointer items-center gap-[9px] rounded-[8px] px-2 py-1 text-left"
    >
      {content}
    </button>
  );
}
