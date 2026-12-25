import { ChevronDown, ChevronRight, ExternalLink, Link, MapPin, Video } from "lucide-react";
import { useState } from "react";

import {
  findVideoCallUrl,
  isJoinLinkLocation,
  isLink,
  isVideoCallUrl,
} from "@airdust/shared/calendarLinks";
import { dropMeetNotice } from "@airdust/shared/eventNotes";

import { openExternalLink } from "../lib/desktopHost.ts";
import type { CalendarEventItem } from "../lib/workspaceTypes.ts";
import { OverlapCue } from "./ui/overlap-cue.tsx";

function collectPlainText(node: Node, out: Array<string>): void {
  if (node.nodeType === Node.TEXT_NODE) {
    out.push(node.textContent ?? "");
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const tag = (node as Element).tagName.toLowerCase();
  if (tag === "script" || tag === "style") return;
  if (tag === "br") {
    out.push("\n");
    return;
  }
  if (tag === "li") out.push("\n• ");
  for (const child of node.childNodes) {
    collectPlainText(child, out);
  }
  if (/^(?:p|div|tr|h[1-6]|li|ul|ol)$/.test(tag)) {
    out.push("\n");
  }
}

function cleanEventDescription(raw: string): string {
  const doc = new DOMParser().parseFromString(dropMeetNotice(raw), "text/html");
  const parts: Array<string> = [];
  collectPlainText(doc.body, parts);
  return parts
    .join("")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Built-in calendar event drawer body with location, video link, and collapsible description. */
export function CalendarEventDetailBody({ ev }: { readonly ev: CalendarEventItem }) {
  const [descriptionOpen, setDescriptionOpen] = useState(true);
  const joinUrl = findVideoCallUrl(ev);
  const pageUrl = isLink(ev.joinUrl) && !isVideoCallUrl(ev.joinUrl) ? ev.joinUrl : undefined;
  const place = [isJoinLinkLocation(ev) ? undefined : ev.locationName, ev.locationAddress]
    .filter((part) => part !== undefined)
    .join(" · ");
  const cleanedText = cleanEventDescription(ev.description);

  return (
    <div className="mt-4 flex flex-col items-start gap-3 text-[13px] leading-5 text-ink-secondary">
      {ev.isCancelled && <span className="font-medium text-ink">Cancelled</span>}
      {ev.overlapSummary !== undefined && <OverlapCue label={ev.overlapSummary} />}
      {place.length > 0 && (
        <div className="flex items-start gap-2 text-[12.5px] text-ink">
          <MapPin size={13.5} className="mt-0.5 shrink-0 text-ink-muted" />
          <span className="min-w-0 [overflow-wrap:anywhere] break-words">{place}</span>
        </div>
      )}
      {joinUrl !== undefined && (
        <button
          type="button"
          onClick={() => openExternalLink(joinUrl)}
          className="inline-flex cursor-pointer items-center gap-1.5 text-[12.5px] font-medium text-ink underline-offset-2 hover:underline"
        >
          <Video size={13.5} className="shrink-0 text-ink-muted" />
          <span>Join video call</span>
          <ExternalLink size={11.5} className="shrink-0 text-ink-muted" />
        </button>
      )}
      {pageUrl !== undefined && (
        <button
          type="button"
          onClick={() => openExternalLink(pageUrl)}
          className="flex max-w-full cursor-pointer items-center gap-1.5 text-left text-[12.5px] text-ink underline-offset-2 hover:underline"
        >
          <Link size={13.5} className="shrink-0 text-ink-muted" />
          <span className="truncate">{pageUrl}</span>
        </button>
      )}
      {cleanedText.length > 0 && (
        <div className="w-full border-t border-hairline pt-3">
          <button
            type="button"
            onClick={() => setDescriptionOpen((prev) => !prev)}
            aria-expanded={descriptionOpen}
            className="mb-1.5 inline-flex cursor-pointer items-center gap-1 text-[11.5px] font-medium text-ink-muted hover:text-ink"
          >
            {descriptionOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            <span>Description</span>
          </button>
          {descriptionOpen && (
            <p className="text-[13px] leading-[1.55] [overflow-wrap:anywhere] break-words whitespace-pre-wrap text-ink-secondary">
              {cleanedText}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
