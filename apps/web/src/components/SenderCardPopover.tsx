import { CheckIcon, CopyIcon, MailIcon, MapPinIcon, MessageSquareIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { PresenceInfo, UserProfile } from "@teamdust/contracts";

import { presenceLabel } from "../lib/presence.ts";
import { useDismiss } from "../lib/useDismiss.ts";
import { SenderAvatar } from "./SenderAvatar.tsx";
import { Button } from "./ui/button.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { MARKER_ICON, SMALL_ICON } from "./ui/icons.tsx";

export interface SenderCardTarget {
  readonly tenantId: string;
  readonly mri: string;
  readonly displayName: string;
  readonly email: string | null;
  readonly isSelf: boolean;
  readonly anchorX: number;
  readonly anchorY: number;
}

interface SenderCardPopoverProps {
  readonly target: SenderCardTarget;
  readonly presence: PresenceInfo | undefined;
  readonly accountMismatch?: boolean | undefined;
  readonly onLookupProfile: (target: {
    readonly tenantId: string;
    readonly mri: string;
    readonly displayName: string;
    readonly email: string | null;
  }) => Promise<UserProfile | null>;
  readonly onStartDirectChat: (tenantId: string, mri: string) => Promise<void>;
  readonly onClose: () => void;
}

/** Compact warm-stone profile popover shown when clicking any sender avatar or display name. */
export function SenderCardPopover({
  target,
  presence,
  accountMismatch = false,
  onLookupProfile,
  onStartDirectChat,
  onClose,
}: SenderCardPopoverProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [startingChat, setStartingChat] = useState(false);

  useDismiss(containerRef, true, onClose);

  useEffect(() => {
    if (accountMismatch) return;
    let cancelled = false;
    void onLookupProfile({
      tenantId: target.tenantId,
      mri: target.mri,
      displayName: target.displayName,
      email: target.email,
    }).then((found) => {
      if (!cancelled) setProfile(found);
    });
    return () => {
      cancelled = true;
    };
  }, [
    accountMismatch,
    onLookupProfile,
    target.displayName,
    target.email,
    target.mri,
    target.tenantId,
  ]);

  const email = profile?.email ?? target.email;
  const roleLine = [profile?.jobTitle, profile?.department].filter(Boolean).join(" · ");
  const placeLine = [profile?.companyName, profile?.location].filter(Boolean).join(" · ");
  const availabilityWord = presence ? presenceLabel(presence.availability) : null;

  const viewportW = typeof window !== "undefined" ? window.innerWidth : 1280;
  const viewportH = typeof window !== "undefined" ? window.innerHeight : 800;
  const left = Math.max(16, Math.min(target.anchorX, viewportW - 316));
  const top = Math.max(16, Math.min(target.anchorY + 8, viewportH - 250));

  const handleCopyEmail = () => {
    if (!email) return;
    void navigator.clipboard?.writeText(email).then(() => {
      setCopiedEmail(true);
      window.setTimeout(() => setCopiedEmail(false), 1400);
    });
  };

  const handleMessage = async () => {
    if (startingChat || accountMismatch) return;
    setStartingChat(true);
    await onStartDirectChat(target.tenantId, target.mri);
    setStartingChat(false);
    onClose();
  };

  const canMessage = !target.isSelf && !accountMismatch;

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-label={target.displayName}
      data-sender-card={target.mri}
      style={{ left, top }}
      className="fixed z-50 w-[300px] animate-(--animate-popover-in) rounded-popover border border-popover-border bg-popover p-4 shadow-popover"
    >
      <div className="flex items-start gap-3">
        <SenderAvatar
          label={target.displayName}
          seed={target.mri}
          own={target.isSelf}
          size={36}
          availability={presence?.availability}
        />
        <div className="min-w-0 flex-1">
          <div className="truncate text-ui font-semibold text-fg">{target.displayName}</div>
          {availabilityWord ? (
            <div className="truncate text-meta text-secondary">
              {presence?.statusMessage
                ? `${availabilityWord} · ${presence.statusMessage}`
                : availabilityWord}
            </div>
          ) : null}
        </div>
        <IconButton label="Close profile card" size="small" onClick={onClose}>
          <XIcon {...SMALL_ICON} />
        </IconButton>
      </div>

      {roleLine.length > 0 || placeLine.length > 0 || email ? (
        <div className="mt-3 space-y-1.5 border-t border-panel-divider pt-3 text-label">
          {roleLine.length > 0 ? <div className="text-fg-read">{roleLine}</div> : null}
          {placeLine.length > 0 ? (
            <div className="flex items-center gap-1.5 text-meta text-secondary">
              <MapPinIcon size={12} strokeWidth={2.2} className="shrink-0 text-icon" />
              <span className="truncate">{placeLine}</span>
            </div>
          ) : null}
          {email ? (
            <div className="flex items-center gap-1.5 text-meta text-secondary">
              <MailIcon size={12} strokeWidth={2.2} className="shrink-0 text-icon" />
              <span className="truncate select-text">{email}</span>
            </div>
          ) : null}
        </div>
      ) : null}

      {canMessage || email ? (
        <div className="mt-3.5 flex items-center gap-2">
          {canMessage ? (
            <Button
              tone="soft"
              size="small"
              disabled={startingChat}
              onClick={() => void handleMessage()}
              className="flex-1 justify-center gap-1.5"
            >
              <MessageSquareIcon {...MARKER_ICON} />
              Message
            </Button>
          ) : null}
          {email ? (
            <Button
              tone="plain"
              size="small"
              onClick={handleCopyEmail}
              className="gap-1.5 border border-hairline-strong"
            >
              {copiedEmail ? <CheckIcon {...MARKER_ICON} /> : <CopyIcon {...MARKER_ICON} />}
              {copiedEmail ? "Copied" : "Copy email"}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
