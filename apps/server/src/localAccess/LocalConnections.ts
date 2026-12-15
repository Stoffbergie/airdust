// @effect-diagnostics nodeBuiltinImport:off globalJsonInEffect:off -- Stores SHA-256 hashed scoped bearer tokens with 0600 permissions.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  ALL_LOCAL_GROUPS,
  LocalAccessError,
  type CreatedLocalConnection,
  type CreateLocalConnectionInput,
  type LocalActionGroup,
  type LocalConnection,
  type RevokeLocalConnectionInput,
  type UpdateLocalConnectionInput,
} from "@teamdust/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ServerConfig } from "../config.ts";

const TOKEN_PREFIX = "tdc_";
const CONNECTIONS_FILE = "local-connections.json";

interface StoredConnectionRecord {
  readonly id: string;
  readonly name: string;
  readonly tokenHash: string;
  readonly groups: ReadonlyArray<LocalActionGroup>;
  readonly allowedTenants?: ReadonlyArray<string>;
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
}

export function sha256Hex(value: string): string {
  return NodeCrypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function timingSafeHexEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  return NodeCrypto.timingSafeEqual(Buffer.from(left, "utf8"), Buffer.from(right, "utf8"));
}

function normalizeAllowedTenants(
  tenants?: ReadonlyArray<string>,
): ReadonlyArray<string> | undefined {
  if (tenants === undefined) return undefined;
  const unique: Array<string> = [];
  const seen = new Set<string>();
  for (const tenant of tenants) {
    const trimmed = tenant.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    unique.push(trimmed);
  }
  return unique.length > 0 ? unique : undefined;
}

function toPublicConnection(record: StoredConnectionRecord): LocalConnection {
  const allowedTenants = normalizeAllowedTenants(record.allowedTenants);
  return {
    id: record.id,
    name: record.name,
    groups: [...record.groups],
    ...(allowedTenants !== undefined ? { allowedTenants: [...allowedTenants] } : {}),
    createdAt: record.createdAt,
    lastUsedAt: record.lastUsedAt,
  };
}

function readRecords(filePath: string): Array<StoredConnectionRecord> {
  try {
    if (!NodeFS.existsSync(filePath)) return [];
    const parsed = JSON.parse(NodeFS.readFileSync(filePath, "utf8")) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is StoredConnectionRecord =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as StoredConnectionRecord).id === "string" &&
        typeof (item as StoredConnectionRecord).tokenHash === "string",
    );
  } catch {
    return [];
  }
}

function writeRecords(filePath: string, records: ReadonlyArray<StoredConnectionRecord>): void {
  NodeFS.mkdirSync(NodePath.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp.${process.pid}`;
  NodeFS.writeFileSync(tempPath, `${JSON.stringify(records, null, 2)}\n`, { mode: 0o600 });
  NodeFS.chmodSync(tempPath, 0o600);
  NodeFS.renameSync(tempPath, filePath);
}

function dedupeGroups(groups?: ReadonlyArray<LocalActionGroup>): ReadonlyArray<LocalActionGroup> {
  if (groups === undefined || groups.length === 0) return ALL_LOCAL_GROUPS;
  return ALL_LOCAL_GROUPS.filter((group) => groups.includes(group));
}

export class LocalConnections extends Context.Service<
  LocalConnections,
  {
    readonly list: Effect.Effect<ReadonlyArray<LocalConnection>>;
    readonly create: (
      input: CreateLocalConnectionInput,
    ) => Effect.Effect<CreatedLocalConnection, LocalAccessError>;
    readonly update: (
      input: UpdateLocalConnectionInput,
    ) => Effect.Effect<LocalConnection, LocalAccessError>;
    readonly revoke: (
      input: RevokeLocalConnectionInput,
    ) => Effect.Effect<{ readonly revoked: true }, LocalAccessError>;
    readonly authenticate: (token: string) => Effect.Effect<LocalConnection | null>;
  }
>()("@teamdust/server/localAccess/LocalConnections") {}

export const layer = Layer.effect(
  LocalConnections,
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const filePath = NodePath.join(config.dataDir, CONNECTIONS_FILE);

    return LocalConnections.of({
      list: Effect.sync(() => readRecords(filePath).map(toPublicConnection)),

      create: Effect.fn("LocalConnections.create")(function* (input) {
        const nowIso = DateTime.formatIso(yield* DateTime.now);
        const token = `${TOKEN_PREFIX}${NodeCrypto.randomBytes(24).toString("base64url")}`;
        const id = `conn_${NodeCrypto.randomBytes(8).toString("hex")}`;
        const allowedTenants = normalizeAllowedTenants(input.allowedTenants);
        const record: StoredConnectionRecord = {
          id,
          name: input.name.trim(),
          tokenHash: sha256Hex(token),
          groups: dedupeGroups(input.groups),
          ...(allowedTenants !== undefined ? { allowedTenants } : {}),
          createdAt: nowIso,
          lastUsedAt: null,
        };
        const records = readRecords(filePath);
        records.push(record);
        writeRecords(filePath, records);
        return { connection: toPublicConnection(record), token };
      }),

      update: Effect.fn("LocalConnections.update")(function* (input) {
        const records = readRecords(filePath);
        const index = records.findIndex((record) => record.id === input.id);
        if (index === -1) {
          return yield* new LocalAccessError({
            code: "notFound",
            detail: `No local connection with id ${input.id}.`,
            next: "List active connections first.",
          });
        }
        const existing = records[index]!;
        const nextAllowedTenants =
          input.allowedTenants !== undefined
            ? normalizeAllowedTenants(input.allowedTenants)
            : normalizeAllowedTenants(existing.allowedTenants);
        const updated: StoredConnectionRecord = {
          id: existing.id,
          name: input.name?.trim() || existing.name,
          tokenHash: existing.tokenHash,
          groups: input.groups !== undefined ? dedupeGroups(input.groups) : existing.groups,
          ...(nextAllowedTenants !== undefined ? { allowedTenants: nextAllowedTenants } : {}),
          createdAt: existing.createdAt,
          lastUsedAt: existing.lastUsedAt,
        };
        records[index] = updated;
        writeRecords(filePath, records);
        return toPublicConnection(updated);
      }),

      revoke: Effect.fn("LocalConnections.revoke")(function* (input) {
        const records = readRecords(filePath);
        const next = records.filter((record) => record.id !== input.id);
        if (next.length === records.length) {
          return yield* new LocalAccessError({
            code: "notFound",
            detail: `No local connection with id ${input.id}.`,
            next: "List active connections first.",
          });
        }
        writeRecords(filePath, next);
        return { revoked: true } as const;
      }),

      authenticate: Effect.fn("LocalConnections.authenticate")(function* (token) {
        const trimmed = token.trim();
        if (trimmed.length === 0) return null;
        const hash = sha256Hex(trimmed);
        const records = readRecords(filePath);
        const index = records.findIndex((record) => timingSafeHexEqual(record.tokenHash, hash));
        if (index === -1) return null;
        const nowIso = DateTime.formatIso(yield* DateTime.now);
        const matched = records[index]!;
        const updated: StoredConnectionRecord = { ...matched, lastUsedAt: nowIso };
        records[index] = updated;
        writeRecords(filePath, records);
        return toPublicConnection(updated);
      }),
    });
  }),
);
