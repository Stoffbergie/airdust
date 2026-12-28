// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import type { MailScriptRunner } from "../adapters/mail/mailScripting.ts";
import { applyInboxUndo } from "../server/rpcHelpers.ts";
import { connectNewAgent, setAgentRevoked } from "../store/AgentSourceMutations.ts";
import { createLocalAgentDraft, stageApproveAgentDraft } from "../store/DraftMutations.ts";
import { setInboxItemState, stageNewMail } from "../store/InboxMutations.ts";
import { sqlGet } from "../store/queryRows.ts";
import { updateSafetyPolicy } from "../store/SafetyPolicy.ts";
import { StoreDb } from "../store/StoreDb.ts";
import { dispatchPendingOutbox } from "./outboxDispatcher.ts";
import { reconcileUncertainMailOutbox } from "./reconcileUncertainMail.ts";

const tempDirs: Array<string> = [];

function makeTempDir(prefix: string): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

const NOOP_RUNNER: MailScriptRunner = {
  runAppleScript: () => Promise.resolve({ ok: false, reason: "not_darwin" }),
  dispose: () => undefined,
};

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Single outbox dispatcher invariants", () => {
  it("never flushes historical staged_no_send rows when allowSend flips on, and respects undoGraceMs", async () => {
    const dir = makeTempDir("airdust-outbox-");
    const store = new StoreDb({ dbPath: NodePath.join(dir, "store.sqlite"), allowSend: false });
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
      });

      const oldStaged = stageNewMail(store, {
        accountId: "mail:dirk@tidewell.co",
        accountAddress: "dirk@tidewell.co",
        to: "annelie@tidewell.co",
        subject: "Staged while off",
        body: "Must never send later",
      });
      expect(oldStaged.state).toBe("staged_no_send");

      store.setSafetyPolicy({ ...store.safety, allowSend: true });

      const newPending = stageNewMail(store, {
        accountId: "mail:dirk@tidewell.co",
        accountAddress: "dirk@tidewell.co",
        to: "annelie@tidewell.co",
        subject: "Staged while on",
        body: "Ready after grace period",
      });
      expect(newPending.state).toBe("pending_undo");

      const sentIds: Array<string> = [];
      const tooEarly = await dispatchPendingOutbox(store, {
        mode: "live",
        dataDir: dir,
        runner: NOOP_RUNNER,
        nowMs: Date.now(),
        undoGraceMs: 60_000,
        mailSender: (req) => {
          sentIds.push(req.outboxId);
          return Promise.resolve({ status: "confirmed", providerRef: req.messageId });
        },
      });
      expect(tooEarly.claimed).toBe(0);

      const fixtureBlocked = await dispatchPendingOutbox(store, {
        mode: "local-fixtures",
        dataDir: dir,
        runner: NOOP_RUNNER,
        nowMs: Date.now() + 10_000,
        undoGraceMs: 0,
        mailSender: (req) => {
          sentIds.push(req.outboxId);
          return Promise.resolve({ status: "confirmed", providerRef: req.messageId });
        },
      });
      expect(fixtureBlocked.claimed).toBe(0);

      const dispatched = await dispatchPendingOutbox(store, {
        mode: "live",
        dataDir: dir,
        runner: NOOP_RUNNER,
        nowMs: Date.now() + 10_000,
        undoGraceMs: 5_000,
        mailSender: (req) => {
          sentIds.push(req.outboxId);
          return Promise.resolve({ status: "confirmed", providerRef: req.messageId });
        },
      });
      expect(dispatched.claimed).toBe(1);
      expect(dispatched.confirmed).toBe(1);
      expect(sentIds).toEqual([newPending.outboxId]);

      const oldRow = sqlGet<{ readonly state: string }>(
        store.db,
        `SELECT state FROM outbox WHERE id = ?`,
        oldStaged.outboxId,
      );
      expect(oldRow?.state).toBe("staged_no_send");
    } finally {
      store.close();
    }
  });

  it("enforces disabled-account and agent send_policy checks inside BEGIN IMMEDIATE and never retries uncertain rows", async () => {
    const dir = makeTempDir("airdust-policy-outbox-");
    const store = new StoreDb({
      dbPath: NodePath.join(dir, "store.sqlite"),
      allowSend: true,
      macSecret: "1".repeat(64),
    });
    try {
      store.upsertAccount({
        id: "mail:work@tidewell.co",
        source: "mail",
        displayName: "Work",
        label: "Work",
        address: "work@tidewell.co",
        isPersonal: false,
        freshness: "live",
        enabled: true,
      });
      store.db
        .prepare(
          `INSERT INTO identity_endpoints(account_id, source, subject_id, kind, value_norm, display_name, initials, tint)
           VALUES ('mail:work@tidewell.co', 'mail', 'known@tidewell.co', 'email', 'known@tidewell.co', 'Known', 'KN', 'a')`,
        )
        .run();

      const agent = connectNewAgent(store, {
        clientLabel: "Claude",
        rights: { read: ["mail:work@tidewell.co"], draft: [], write: [], sendPolicy: "known-only" },
      });

      const unknownInboxId = createLocalAgentDraft(store, {
        target: "Stranger <stranger@evil.example>",
        subject: "Unknown recipient",
        body: "Hello",
        accountId: "mail:work@tidewell.co",
        accountAddress: "work@tidewell.co",
      });
      store.db
        .prepare(`UPDATE drafts SET agent_id = ? WHERE inbox_id = ?`)
        .run(agent.agentId, unknownInboxId);
      const unknownApproved = stageApproveAgentDraft(store, unknownInboxId);
      expect(unknownApproved).toBeDefined();

      const knownInboxId = createLocalAgentDraft(store, {
        target: "Known <known@tidewell.co>",
        subject: "Known recipient",
        body: "Hello known",
        accountId: "mail:work@tidewell.co",
        accountAddress: "work@tidewell.co",
      });
      store.db
        .prepare(`UPDATE drafts SET agent_id = ? WHERE inbox_id = ?`)
        .run(agent.agentId, knownInboxId);
      const knownApproved = stageApproveAgentDraft(store, knownInboxId);
      expect(knownApproved).toBeDefined();

      let calls = 0;
      const run1 = await dispatchPendingOutbox(store, {
        mode: "live",
        dataDir: dir,
        runner: NOOP_RUNNER,
        undoGraceMs: 0,
        mailSender: () => {
          calls += 1;
          return Promise.resolve({ status: "uncertain", reason: "timed_out" });
        },
      });
      expect(run1.claimed).toBe(1);
      expect(run1.uncertain).toBe(1);
      expect(calls).toBe(1);

      const unknownRow = sqlGet<{ readonly state: string; readonly provider_ref: string }>(
        store.db,
        `SELECT state, provider_ref FROM outbox WHERE id = ?`,
        unknownApproved?.outboxId ?? "",
      );
      expect(unknownRow?.state).toBe("failed");
      expect(unknownRow?.provider_ref).toBe("error:send_policy_unknown_recipient");

      const run2 = await dispatchPendingOutbox(store, {
        mode: "live",
        dataDir: dir,
        runner: NOOP_RUNNER,
        undoGraceMs: 0,
        mailSender: () => {
          calls += 1;
          return Promise.resolve({ status: "confirmed", providerRef: "never" });
        },
      });
      expect(run2.claimed).toBe(0);
      expect(calls).toBe(1);

      const reconciled = reconcileUncertainMailOutbox(store, () => true);
      expect(reconciled).toBe(1);
      const knownRow = sqlGet<{ readonly state: string }>(
        store.db,
        `SELECT state FROM outbox WHERE id = ?`,
        knownApproved?.outboxId ?? "",
      );
      expect(knownRow?.state).toBe("confirmed");

      const revokedInbox = createLocalAgentDraft(store, {
        target: "Known <known@tidewell.co>",
        subject: "After revoke",
        body: "Blocked",
        accountId: "mail:work@tidewell.co",
        accountAddress: "work@tidewell.co",
      });
      store.db
        .prepare(`UPDATE drafts SET agent_id = ? WHERE inbox_id = ?`)
        .run(agent.agentId, revokedInbox);
      const revokedApproved = stageApproveAgentDraft(store, revokedInbox);
      setAgentRevoked(store, { agentId: agent.agentId, revoked: true });
      const run3 = await dispatchPendingOutbox(store, {
        mode: "live",
        dataDir: dir,
        runner: NOOP_RUNNER,
        undoGraceMs: 0,
        mailSender: () => {
          calls += 1;
          return Promise.resolve({ status: "confirmed", providerRef: "never" });
        },
      });
      expect(run3.claimed).toBe(0);
      expect(calls).toBe(1);
      const revokedRow = sqlGet<{ readonly state: string; readonly provider_ref: string }>(
        store.db,
        `SELECT state, provider_ref FROM outbox WHERE id = ?`,
        revokedApproved?.outboxId ?? "",
      );
      expect(revokedRow?.state).toBe("failed");
      expect(revokedRow?.provider_ref).toBe("error:agent_revoked");

      const lateInbox = createLocalAgentDraft(store, {
        target: "Known <known@tidewell.co>",
        subject: "Approved after revoke",
        body: "Blocked",
        accountId: "mail:work@tidewell.co",
        accountAddress: "work@tidewell.co",
      });
      store.db
        .prepare(`UPDATE drafts SET agent_id = ? WHERE inbox_id = ?`)
        .run(agent.agentId, lateInbox);
      expect(() => stageApproveAgentDraft(store, lateInbox)).toThrow("was revoked");
      const lateDraft = sqlGet<{ readonly state: string }>(
        store.db,
        `SELECT state FROM drafts WHERE inbox_id = ?`,
        lateInbox,
      );
      expect(lateDraft?.state).toBe("pending_review");
    } finally {
      store.close();
    }
  });

  it("stops mid-batch when allowSend turns off, demotes pending_undo, and rejects late undo and attachments", async () => {
    const dir = makeTempDir("airdust-repros-");
    const store = new StoreDb({
      dbPath: NodePath.join(dir, "store.sqlite"),
      allowSend: true,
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
      });

      const m1 = stageNewMail(store, {
        accountId: "mail:dirk@tidewell.co",
        accountAddress: "dirk@tidewell.co",
        to: "a@tidewell.co",
        subject: "First",
        body: "Body 1",
      });
      const m2 = stageNewMail(store, {
        accountId: "mail:dirk@tidewell.co",
        accountAddress: "dirk@tidewell.co",
        to: "b@tidewell.co",
        subject: "Second",
        body: "Body 2",
      });
      const withAtt = stageNewMail(store, {
        accountId: "mail:dirk@tidewell.co",
        accountAddress: "dirk@tidewell.co",
        to: "c@tidewell.co",
        subject: "With att",
        body: "Body 3",
      });
      store.db
        .prepare(
          `UPDATE outbox SET state = 'staged_no_send', payload_json = json_set(payload_json, '$.attachmentNames', json('["contract.pdf"]')) WHERE id = ?`,
        )
        .run(withAtt.outboxId);

      const sentOrder: Array<string> = [];
      const res = await dispatchPendingOutbox(store, {
        mode: "live",
        dataDir: dir,
        runner: NOOP_RUNNER,
        undoGraceMs: 0,
        mailSender: (req) => {
          sentOrder.push(req.outboxId);
          updateSafetyPolicy(store, "live", { allowSend: false });
          return Promise.resolve({ status: "confirmed", providerRef: req.messageId });
        },
      });
      expect(sentOrder).toEqual([m1.outboxId]);
      expect(res.claimed).toBe(1);

      const m2Row = sqlGet<{ readonly state: string }>(
        store.db,
        `SELECT state FROM outbox WHERE id = ?`,
        m2.outboxId,
      );
      expect(m2Row?.state).toBe("staged_no_send");

      expect(() =>
        applyInboxUndo(
          store,
          { id: "draft-1", outboxId: m1.outboxId },
          Date.now(),
          setInboxItemState,
        ),
      ).toThrow(/already/);

      updateSafetyPolicy(store, "live", { allowSend: true });
      store.db
        .prepare(`UPDATE outbox SET state = 'pending_undo' WHERE id = ?`)
        .run(withAtt.outboxId);
      const attRes = await dispatchPendingOutbox(store, {
        mode: "live",
        dataDir: dir,
        runner: NOOP_RUNNER,
        undoGraceMs: 0,
        mailSender: () => Promise.resolve({ status: "confirmed", providerRef: "never" }),
      });
      expect(attRes.failed).toBe(1);
      const attRow = sqlGet<{ readonly provider_ref: string }>(
        store.db,
        `SELECT provider_ref FROM outbox WHERE id = ?`,
        withAtt.outboxId,
      );
      expect(attRow?.provider_ref).toBe("error:attachments_unsupported");

      const localDraftInbox = createLocalAgentDraft(store, {
        target: "Any <any@example.org>",
        subject: "Local user draft",
        body: "Written by user in Airdust",
        accountId: "mail:dirk@tidewell.co",
        accountAddress: "dirk@tidewell.co",
      });
      const localApproved = stageApproveAgentDraft(store, localDraftInbox);
      expect(localApproved?.state).toBe("pending_undo");
      const localRes = await dispatchPendingOutbox(store, {
        mode: "live",
        dataDir: dir,
        runner: NOOP_RUNNER,
        undoGraceMs: 0,
        mailSender: (req) => Promise.resolve({ status: "confirmed", providerRef: req.messageId }),
      });
      expect(localRes.confirmed).toBe(1);
    } finally {
      store.close();
    }
  });
});
