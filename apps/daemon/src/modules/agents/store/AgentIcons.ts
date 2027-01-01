import type { AgentIcon } from "@airdust/contracts";
import { isSameIcon, readAgentIcon, readIconShape } from "@airdust/shared/agents/agentIcon";

import { parseJsonSafe, sqlAll } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";

/** Reads a kept icon again as carefully as the first time, because anything could have changed it. */
export function parseStoredIcon(json: string | null): AgentIcon | undefined {
  const kept = parseJsonSafe<unknown>(json ?? "", undefined);
  return Array.isArray(kept) ? readAgentIcon(kept[0], kept[1]) : undefined;
}

function serializeIcon(icon: AgentIcon | undefined): string | null {
  return icon === undefined ? null : JSON.stringify([readIconShape(icon), icon.color]);
}

/**
 * Whether another connection already has an icon, so that no agent can pass for that one. A revoked
 * one counts, because it can be restored.
 */
export function isIconTaken(store: StoreDb, icon: AgentIcon, ownId?: string): boolean {
  return sqlAll<{ readonly id: string; readonly icon_json: string | null }>(
    store.db,
    `SELECT id, icon_json FROM connections WHERE icon_json IS NOT NULL`,
  ).some(({ id, icon_json }) => {
    const other = parseStoredIcon(icon_json);
    return id !== ownId && other !== undefined && isSameIcon(icon, other);
  });
}

function saveIconColumn(
  store: StoreDb,
  agentId: string,
  column: "icon_json" | "suggested_icon_json",
  icon: AgentIcon | undefined,
): void {
  store.db
    .prepare(`UPDATE connections SET ${column} = ? WHERE id = ?`)
    .run(serializeIcon(icon), agentId);
}

/** The icon a connection would like, unless another one got that meanwhile. */
export function readSuggestedIcon(
  store: StoreDb,
  { id, suggested_icon_json }: { readonly id: string; readonly suggested_icon_json: string | null },
): AgentIcon | undefined {
  const icon = parseStoredIcon(suggested_icon_json);
  return icon === undefined || isIconTaken(store, icon, id) ? undefined : icon;
}

/** Gives a connection the icon the owner chose, or none. That answers what it suggested, too. */
export function setAgentIcon(store: StoreDb, agentId: string, icon: AgentIcon | undefined): void {
  store.transaction(() => {
    saveIconColumn(store, agentId, "icon_json", icon);
    saveIconColumn(store, agentId, "suggested_icon_json", undefined);
  });
  store.bumpRevision();
}

/** Keeps the icon a connection would like, for the owner to use or not. */
export function suggestAgentIcon(store: StoreDb, agentId: string, icon: AgentIcon): void {
  saveIconColumn(store, agentId, "suggested_icon_json", icon);
  store.bumpRevision();
}
