// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  syncCalendarDeleteWriteback,
  syncCalendarUpsertWriteback,
} from "../adapters/calendar/calendarWriteback.ts";
import { messageSpecifier, quoteText } from "../adapters/mail/appleScriptText.ts";
import { hasSentCopyByMessageId } from "../adapters/mail/mailEnvelopeLookup.ts";
import type { MailScriptRunner } from "../adapters/mail/mailScripting.ts";
import { applyMailTriageWriteback } from "../adapters/mail/mailWriteback.ts";
import { upsertLocalCalendarEvent } from "../store/CalendarMutations.ts";
import { sqlGet } from "../store/queryRows.ts";
import { StoreDb } from "../store/StoreDb.ts";
import {
  FAILED_BEFORE_SEND_ERROR,
  SENDER_REJECTED_ERROR,
  sendMailViaAppleMail,
} from "./mailSendAdapter.ts";
import { buildRfc822PlainTextMessage, toMbox } from "./rfc822Mbox.ts";

const tempDirs: Array<string> = [];

function makeTempDir(prefix: string): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("RFC 822, mboxrd, AppleScript safety, and Mail/Calendar writeback gates", () => {
  it("builds header-safe RFC 822 + mboxrd packages and classifies Apple Mail pre-send vs uncertain errors", async () => {
    expect(() =>
      buildRfc822PlainTextMessage({
        from: "a@example.com\r\nBcc: evil@example.com",
        to: ["b@example.com"],
        subject: "Hi",
        bodyText: "Body",
        messageId: "<id@example.com>",
      }),
    ).toThrow(/Invalid header/);

    const raw = buildRfc822PlainTextMessage({
      from: "dirk@tidewell.co",
      to: ["annelie@tidewell.co"],
      subject: "Café update",
      bodyText: "From someone\n>From someone else",
      messageId: "<msg-1@tidewell.co>",
      date: new Date(Date.UTC(2026, 11, 17, 10, 0, 0)),
    });
    const text = new TextDecoder().decode(raw);
    expect(text).toContain("Subject: =?UTF-8?B?");
    expect(text).toContain("Message-ID: <msg-1@tidewell.co>");
    expect(text).toContain('Content-Type: text/plain; charset="UTF-8"');

    const richRaw = buildRfc822PlainTextMessage({
      from: "dirk@tidewell.co",
      to: ["annelie@tidewell.co"],
      subject: "Formatted",
      bodyText:
        "Hello **bold** _italic_ <u>A & B</u> **[Docs](https://example.com/**a**/_b_)** [bad](javascript:alert(1)) <script>x</script>\n- Item 1\n> Quote",
      messageId: "<msg-rich@tidewell.co>",
      date: new Date(Date.UTC(2026, 11, 17, 10, 0, 0)),
    });
    const richText = new TextDecoder().decode(richRaw);
    expect(richText).toContain("Content-Type: multipart/alternative;");
    const htmlPartB64 =
      richText
        .split(
          'Content-Type: text/html; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n',
        )[1]
        ?.split("\r\n--")[0] ?? "";
    const decodedHtml = Buffer.from(htmlPartB64.replace(/\r\n/g, ""), "base64").toString("utf8");
    expect(decodedHtml).toContain("<strong>bold</strong>");
    expect(decodedHtml).toContain("<em>italic</em>");
    expect(decodedHtml).toContain("<u>A &amp; B</u>");
    expect(decodedHtml).toContain(
      '<strong><a href="https://example.com/**a**/_b_" rel="noopener noreferrer">Docs</a></strong>',
    );
    expect(decodedHtml).toContain("<ul><li>Item 1</li></ul>");
    expect(decodedHtml).toContain("<blockquote");
    expect(decodedHtml).not.toContain("<script>");
    expect(decodedHtml).not.toContain('href="javascript:');

    const mboxText = new TextDecoder().decode(
      toMbox(
        new TextEncoder().encode("From test\n>From nested\nNormal\n"),
        new Date(Date.UTC(2026, 11, 17, 10, 0, 0)),
      ),
    );
    expect(mboxText).toContain(
      "From MAILER-DAEMON Thu Dec 17 10:00:00 2026\n>From test\n>>From nested\nNormal\n\n",
    );

    expect(quoteText('a"b\\c\n')).toBe('"a\\"b\\\\c\\n"');
    expect(() =>
      messageSpecifier({ accountId: "acc", path: ["INBOX"], isLocal: false }, "123 or true"),
    ).toThrow(/numeric row id/);

    const dir = makeTempDir("airdust-send-cls-");
    let step = 0;
    const senderRejected = await sendMailViaAppleMail(
      {
        outboxId: "outbox-1",
        from: "dirk@tidewell.co",
        to: ["annelie@tidewell.co"],
        subject: "Test",
        bodyText: "Body",
        messageId: "<m1@tidewell.co>",
      },
      {
        dataDir: dir,
        findImported: () => ["Import", "AirdustPkg"],
        pollAttempts: 1,
        pollIntervalMs: 1,
        runner: {
          runAppleScript: () => {
            step += 1;
            if (step === 1 || step === 3) return Promise.resolve({ ok: true, text: "" });
            return Promise.resolve({
              ok: false,
              reason: "script_failed",
              errorNumber: SENDER_REJECTED_ERROR,
            });
          },
          dispose: () => undefined,
        },
      },
    );
    expect(senderRejected).toEqual({ status: "failed", reason: "sender_rejected_by_mail" });

    step = 0;
    const preSendFail = await sendMailViaAppleMail(
      {
        outboxId: "outbox-2",
        from: "dirk@tidewell.co",
        to: ["annelie@tidewell.co"],
        subject: "Test",
        bodyText: "Body",
        messageId: "<m2@tidewell.co>",
      },
      {
        dataDir: dir,
        findImported: () => ["Import", "AirdustPkg"],
        pollAttempts: 1,
        pollIntervalMs: 1,
        runner: {
          runAppleScript: () => {
            step += 1;
            if (step === 1 || step === 3) return Promise.resolve({ ok: true, text: "" });
            return Promise.resolve({
              ok: false,
              reason: "script_failed",
              errorNumber: FAILED_BEFORE_SEND_ERROR,
            });
          },
          dispose: () => undefined,
        },
      },
    );
    expect(preSendFail).toEqual({ status: "failed", reason: "failed_before_send" });

    step = 0;
    const inFlightTimeout = await sendMailViaAppleMail(
      {
        outboxId: "outbox-3",
        from: "dirk@tidewell.co",
        to: ["annelie@tidewell.co"],
        subject: "Test",
        bodyText: "Body",
        messageId: "<m3@tidewell.co>",
      },
      {
        dataDir: dir,
        findImported: () => ["Import", "AirdustPkg"],
        pollAttempts: 1,
        pollIntervalMs: 1,
        runner: {
          runAppleScript: () => {
            step += 1;
            if (step === 1) return Promise.resolve({ ok: true, text: "" });
            return Promise.resolve({ ok: false, reason: "timed_out" });
          },
          dispose: () => undefined,
        },
      },
    );
    expect(inFlightTimeout).toEqual({ status: "uncertain", reason: "timed_out" });
  });

  it("gates Mail and Calendar writeback strictly on live mode + allowWriteback, omits update calendarId/alarms, and reconciles via message_global_data", async () => {
    const dir = makeTempDir("airdust-wb-");
    const store = new StoreDb({
      dbPath: NodePath.join(dir, "store.sqlite"),
      allowSend: false,
      allowWriteback: false,
    });
    try {
      store.upsertAccount({
        id: "mail:dirk@tidewell.co",
        source: "mail",
        displayName: "Work",
        label: "Work",
        address: "dirk@tidewell.co",
        isPersonal: false,
        freshness: "live",
        enabled: true,
        signatureText: "",
      });
      store.upsertItem({
        id: "mail-row-42",
        accountId: "mail:dirk@tidewell.co",
        source: "mail",
        kind: "mail",
        threadId: "t-42",
        externalId: "42",
        globalKey: "<42@example.com>",
        senderSubjectId: "a@example.com",
        senderName: "Alice",
        senderEmail: "a@example.com",
        senderInitials: "AL",
        senderTint: "a",
        createdAt: Date.now(),
        subject: "Hello",
        snippet: "Hello",
        bodyText: "Hello",
        bodyState: 1,
      });
      store.db
        .prepare(
          `INSERT INTO inbox_items(id, account_id, account_label, source, kind, target_id, thread_id, sender, title, snippet, time_label, group_label, arrived_at)
           VALUES ('inbox-42', 'mail:dirk@tidewell.co', 'Work', 'mail', 'mail', 'mail-row-42', 't-42', 'Alice', 'Hello', 'Hello', '10:00', 'Today', ?)`,
        )
        .run(Date.now());

      const scriptsRun: Array<string> = [];
      const runner: MailScriptRunner = {
        runAppleScript: (src) => {
          scriptsRun.push(src);
          return Promise.resolve({ ok: true, text: "ok" });
        },
        dispose: () => undefined,
      };

      const gatedOff = await applyMailTriageWriteback(store, {
        mode: "live",
        inboxId: "inbox-42",
        action: "markRead",
        runner,
        lookupTargets: () => [
          {
            rowId: "42",
            accountUuid: "ACC-1",
            mailboxPath: ["INBOX"],
            isLocal: false,
            isGmail: false,
          },
        ],
      });
      expect(gatedOff.skippedReason).toBe("writeback_disabled");
      expect(scriptsRun.length).toBe(0);

      store.setSafetyPolicy({ allowSend: false, allowWriteback: true });
      const gmailArchive = await applyMailTriageWriteback(store, {
        mode: "live",
        inboxId: "inbox-42",
        action: "archive",
        runner,
        lookupTargets: () => [
          {
            rowId: "42",
            accountUuid: "ACC-GM",
            mailboxPath: ["[Gmail]", "All Mail"],
            isLocal: false,
            isGmail: true,
          },
        ],
      });
      expect(gmailArchive.skippedReason).toBe("gmail_or_local_settle_only");
      expect(scriptsRun.length).toBe(0);

      const imapRead = await applyMailTriageWriteback(store, {
        mode: "live",
        inboxId: "inbox-42",
        action: "markRead",
        runner,
        lookupTargets: () => [
          {
            rowId: "42",
            accountUuid: "ACC-1",
            mailboxPath: ["INBOX"],
            isLocal: false,
            isGmail: false,
          },
        ],
      });
      expect(imapRead).toEqual({ ok: true, applied: 1 });
      expect(scriptsRun[0]).toContain("whose id is 42");

      store.upsertAccount({
        id: "calendar:CAL-WORK",
        source: "calendar",
        displayName: "Work",
        label: "Work",
        address: "CAL-WORK",
        isPersonal: false,
        freshness: "live",
        enabled: true,
        signatureText: "",
      });
      const localEventId = upsertLocalCalendarEvent(store, {
        title: "Review",
        accountId: "calendar:CAL-WORK",
        startAt: Date.UTC(2026, 11, 17, 14, 0),
        endAt: Date.UTC(2026, 11, 17, 14, 30),
      });
      const calFixtureBlocked = await syncCalendarUpsertWriteback(store, {
        mode: "local-fixtures",
        eventId: localEventId,
        isNew: true,
        executor: () =>
          Promise.resolve({ ok: true, providerEventId: "EK-1", occurrenceKey: "orig:1" }),
      });
      expect(calFixtureBlocked.error).toBe("writeback_disabled");

      const calCreated = await syncCalendarUpsertWriteback(store, {
        mode: "live",
        eventId: localEventId,
        isNew: true,
        executor: () =>
          Promise.resolve({
            ok: true,
            providerEventId: "EK-123",
            icalUid: "UID-123",
            calendarId: "CAL-WORK",
            calendarTitle: "Work",
            occurrenceKey: "orig:1797516000000",
          }),
      });
      expect(calCreated.ok).toBe(true);
      const reconciledEv = sqlGet<{ readonly id: string; readonly provider_event_id: string }>(
        store.db,
        `SELECT id, provider_event_id FROM calendar_events WHERE provider_event_id = 'EK-123'`,
      );
      expect(reconciledEv?.id).toBe("ek-EK-123-orig:1797516000000");

      let capturedUpdate: Record<string, unknown> = {};
      await syncCalendarUpsertWriteback(store, {
        mode: "live",
        eventId: "ek-EK-123-orig:1797516000000",
        isNew: false,
        executor: (_op, payload) => {
          capturedUpdate = { ...payload };
          return Promise.resolve({
            ok: true,
            providerEventId: "EK-123",
            occurrenceKey: "orig:1797519600000",
          });
        },
      });
      expect(capturedUpdate["calendarId"]).toBeUndefined();
      expect(capturedUpdate["reminderMinutes"]).toBeUndefined();
      expect(capturedUpdate["location"]).toBe("");
      const movedEv = sqlGet<{ readonly id: string }>(
        store.db,
        `SELECT id FROM calendar_events WHERE provider_event_id = 'EK-123'`,
      );
      expect(movedEv?.id).toBe("ek-EK-123-orig:1797519600000");

      const calDeleted = await syncCalendarDeleteWriteback(store, {
        mode: "live",
        providerEventId: "EK-123",
        executor: (op, payload) =>
          Promise.resolve({ ok: op === "delete" && payload.providerEventId === "EK-123" }),
      });
      expect(calDeleted.ok).toBe(true);

      const envPath = NodePath.join(dir, "Envelope Index");
      const envDb = new DatabaseSync(envPath);
      envDb.exec(`
        CREATE TABLE mailboxes (ROWID INTEGER PRIMARY KEY, url TEXT);
        CREATE TABLE message_global_data (ROWID INTEGER PRIMARY KEY, message_id_header TEXT);
        CREATE TABLE messages (ROWID INTEGER PRIMARY KEY, mailbox INTEGER, global_message_id INTEGER, message_id INTEGER, deleted INTEGER);
        INSERT INTO mailboxes VALUES (1, 'imap://UUID-1/Sent%20Messages');
        INSERT INTO message_global_data VALUES (7, '<airdust-real-id@tidewell.co>');
        INSERT INTO messages VALUES (10, 1, 7, 123456789, 0);
      `);
      envDb.close();
      expect(hasSentCopyByMessageId("<airdust-real-id@tidewell.co>", envPath)).toBe(true);
      expect(hasSentCopyByMessageId("<other@tidewell.co>", envPath)).toBe(false);
    } finally {
      store.close();
    }
  });
});
