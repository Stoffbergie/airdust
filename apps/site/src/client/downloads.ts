import { all, TOUCH_ONLY } from "./page.ts";

function mailLink(url: string): string {
  const subject = encodeURIComponent(document.title);
  return `mailto:?subject=${subject}&body=${encodeURIComponent(url)}`;
}

async function sendLink(): Promise<void> {
  const url = `${location.origin}/`;
  if (typeof navigator.share !== "function") {
    location.href = mailLink(url);
    return;
  }
  try {
    await navigator.share({ title: document.title, url });
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "AbortError")) {
      location.href = mailLink(url);
    }
  }
}

/** A phone cannot run a Mac app, so there the download buttons send the link instead. */
export function startDownloads(): void {
  for (const link of all(".get")) {
    link.addEventListener("click", (event) => {
      if (matchMedia(TOUCH_ONLY).matches) {
        event.preventDefault();
        void sendLink();
      }
    });
  }
}
