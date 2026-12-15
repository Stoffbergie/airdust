import { describe, expect, it } from "vite-plus/test";

import {
  initialUpdateState,
  onCheckStarted,
  onDownloadProgress,
  onUpdateAvailable,
  onUpdateDownloaded,
  onUpdateError,
  onUpdateNotAvailable,
} from "./updateState.ts";

describe("updateState", () => {
  it("walks through check -> available -> downloading -> downloaded", () => {
    const idle = initialUpdateState("2.0.0");
    expect(idle.status).toBe("idle");
    expect(idle.currentVersion).toBe("2.0.0");

    const checking = onCheckStarted(idle);
    expect(checking.status).toBe("checking");
    expect(onCheckStarted(checking)).toBe(checking);

    const available = onUpdateAvailable(checking, "2.0.1");
    expect(available.status).toBe("available");
    expect(available.availableVersion).toBe("2.0.1");
    expect(available.progressPercent).toBe(0);

    const half = onDownloadProgress(available, 49.6);
    expect(half.status).toBe("downloading");
    expect(half.progressPercent).toBe(50);
    expect(onDownloadProgress(half, 50)).toBe(half);

    const clampedHigh = onDownloadProgress(half, 140);
    expect(clampedHigh.progressPercent).toBe(100);
    const clampedLow = onDownloadProgress(half, -10);
    expect(clampedLow.progressPercent).toBe(0);

    const downloaded = onUpdateDownloaded(clampedHigh, "2.0.1");
    expect(downloaded.status).toBe("downloaded");
    expect(downloaded.downloadedVersion).toBe("2.0.1");
    expect(downloaded.progressPercent).toBe(100);
    expect(onCheckStarted(downloaded)).toBe(downloaded);
    expect(onDownloadProgress(downloaded, 25)).toBe(downloaded);
    expect(onUpdateNotAvailable(downloaded)).toBe(downloaded);
  });

  it("preserves disabled state across all transitions", () => {
    const disabled = initialUpdateState("2.0.0", "Only in the installed app");
    expect(disabled.status).toBe("disabled");
    expect(disabled.message).toBe("Only in the installed app");

    expect(onCheckStarted(disabled)).toBe(disabled);
    expect(onUpdateAvailable(disabled, "2.0.1")).toBe(disabled);
    expect(onDownloadProgress(disabled, 50)).toBe(disabled);
    expect(onUpdateDownloaded(disabled, "2.0.1")).toBe(disabled);
    expect(onUpdateNotAvailable(disabled)).toBe(disabled);
    expect(onUpdateError(disabled, "Network down")).toBe(disabled);
  });

  it("handles upToDate and error transitions cleanly", () => {
    const idle = initialUpdateState("2.0.0");
    const upToDate = onUpdateNotAvailable(onCheckStarted(idle));
    expect(upToDate.status).toBe("upToDate");
    expect(onUpdateNotAvailable(upToDate)).toBe(upToDate);

    const errored = onUpdateError(onUpdateAvailable(idle, "2.0.1"), "HTTP 502");
    expect(errored.status).toBe("error");
    expect(errored.message).toBe("HTTP 502");
    expect(errored.downloadedVersion).toBeNull();
    expect(errored.progressPercent).toBeNull();
  });
});
