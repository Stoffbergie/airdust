import type { DatabaseSync } from "node:sqlite";

import type { OwnPresenceView } from "@airdust/contracts";
import { buildSenderVisual } from "@airdust/shared/people/senderVisual";

import { sqlGet } from "../../../store/queryRows.ts";
import { readPersonPictureUrl, SELF_PERSON } from "../../people/store/personPictures.ts";

/** Finds how the owner looks: the first picture among these accounts, over their initials. */
export function readOwnFace(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
): OwnPresenceView["face"] {
  const self = sqlGet<{ readonly name: string }>(
    db,
    `SELECT display_name AS name FROM identity_endpoints
     WHERE is_self = 1 AND display_name != '' LIMIT 1`,
  );
  const visual =
    self === undefined ? { initials: "", tint: "a" as const } : buildSenderVisual(self.name);
  for (const accountId of accountIds) {
    const avatarUrl = readPersonPictureUrl(db, accountId, SELF_PERSON);
    if (avatarUrl !== undefined) return { ...visual, avatarUrl };
  }
  return visual;
}
