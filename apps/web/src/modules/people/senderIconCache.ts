import { useEffect, useSyncExternalStore } from "react";

import { whileWindowIsUsed } from "../../window/whileWindowIsUsed.ts";
import { useFailedPicturesAfterOffline } from "../files/usePictureFailure.ts";

const settledUrls = new Map<string, string | null>();
const inflightImages = new Map<string, HTMLImageElement>();
const listenersByDomain = new Map<string, Set<() => void>>();
/** Part of the address, so that an icon asked for again does not get the answer still on its way. */
let round = 0;

function extractDomainKey(email: string | undefined): string | null {
  if (email === undefined) return null;
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.lastIndexOf("@");
  if (at <= 0) return null;
  const domain = trimmed.slice(at + 1);
  return domain.includes(".") ? domain : null;
}

function notifyDomain(domain: string): void {
  const listeners = listenersByDomain.get(domain);
  if (listeners === undefined) return;
  for (const listener of listeners) listener();
}

function startImagePreload(domain: string, address: string): void {
  if (settledUrls.has(domain) || inflightImages.has(domain)) return;
  const url = `/api/sender-icon?address=${encodeURIComponent(address)}&round=${String(round)}`;
  const img = new Image();
  inflightImages.set(domain, img);
  const finish = (resolved: string | null) => {
    if (inflightImages.get(domain) !== img) return;
    inflightImages.delete(domain);
    if (settledUrls.size >= 400) {
      const oldest = settledUrls.keys().next().value;
      if (oldest !== undefined) settledUrls.delete(oldest);
    }
    settledUrls.set(domain, resolved);
    notifyDomain(domain);
  };
  img.onload = () => {
    if (img.naturalWidth > 0 && img.naturalHeight > 0) finish(url);
    else finish(null);
  };
  img.onerror = () => finish(null);
  img.src = url;
}

function askForMissingIcons(): void {
  round += 1;
  inflightImages.clear();
  for (const [domain, url] of settledUrls) if (url === null) settledUrls.delete(domain);
  for (const domain of listenersByDomain.keys()) startImagePreload(domain, `icon@${domain}`);
}

/**
 * Asks again for the icons that were not found, once there is a connection to find them with. That
 * can have come back unseen while the window was hidden.
 */
export function useMissingIconsAfterOffline(isOffline: boolean): void {
  useFailedPicturesAfterOffline(isOffline);
  useEffect(() => {
    if (isOffline) return;
    return whileWindowIsUsed(() => {
      askForMissingIcons();
      return () => undefined;
    });
  }, [isOffline]);
}

/** Resolves a pre-decoded sender domain icon URL with zero layout shift or flicker. */
export function useSenderIconUrl(senderEmail: string | undefined): string | null {
  const domain = extractDomainKey(senderEmail);
  return useSyncExternalStore(
    (onStoreChange) => {
      if (domain === null || senderEmail === undefined) return () => undefined;
      let set = listenersByDomain.get(domain);
      if (set === undefined) {
        set = new Set();
        listenersByDomain.set(domain, set);
      }
      set.add(onStoreChange);
      startImagePreload(domain, senderEmail);
      return () => {
        set.delete(onStoreChange);
        if (set.size === 0) listenersByDomain.delete(domain);
      };
    },
    () => (domain !== null ? (settledUrls.get(domain) ?? null) : null),
    () => null,
  );
}
