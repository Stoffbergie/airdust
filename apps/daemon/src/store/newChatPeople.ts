import type {
  AvatarTint,
  DirectMessageView,
  NewChatPersonOption,
  NewChatTargetOption,
} from "@airdust/contracts";

export type NewChatPresence = DirectMessageView["presence"];

export interface AccountPerson {
  readonly accountId: string;
  readonly source: "teams" | "slack";
  readonly workspaceName: string;
  readonly personId: string;
  readonly name: string;
  readonly email?: string | undefined;
  readonly initials: string;
  readonly tint: AvatarTint;
  readonly avatarUrl?: string | undefined;
  readonly presence: NewChatPresence;
  readonly dmId?: string | undefined;
  readonly lastMs: number;
}

const PRESENCE_RANK: Record<NewChatPresence, number> = {
  online: 5,
  busy: 4,
  meeting: 3,
  idle: 2,
  offline: 1,
  unknown: 0,
};

/** Returns whichever presence state shows the person as more active. */
export function pickStrongerPresence(a: NewChatPresence, b: NewChatPresence): NewChatPresence {
  return PRESENCE_RANK[b] > PRESENCE_RANK[a] ? b : a;
}

function toTarget(person: AccountPerson): NewChatTargetOption {
  return {
    accountId: person.accountId,
    source: person.source,
    workspaceName: person.workspaceName,
    personId: person.personId,
    ...(person.dmId !== undefined ? { dmId: person.dmId } : {}),
  };
}

function canMergeAcrossAccounts(
  group: {
    readonly name: string;
    readonly email?: string | undefined;
    readonly accounts: Set<string>;
  },
  person: AccountPerson,
): boolean {
  if (group.accounts.has(person.accountId)) return false;
  if (group.email !== undefined && person.email !== undefined && group.email === person.email) {
    return true;
  }
  const hasFullName = person.name.trim().includes(" ");
  return hasFullName && group.name.toLowerCase() === person.name.toLowerCase();
}

/** Merges the same person across separate chat accounts and sorts recent conversations first. */
export function mergePeopleAcrossAccounts(
  entries: ReadonlyArray<AccountPerson>,
): Array<NewChatPersonOption> {
  const groups: Array<{
    id: string;
    name: string;
    email?: string | undefined;
    initials: string;
    tint: AvatarTint;
    avatarUrl?: string | undefined;
    presence: NewChatPresence;
    lastMs: number;
    targets: Array<NewChatTargetOption>;
    accounts: Set<string>;
  }> = [];
  for (const person of entries) {
    const match = groups.find((group) => canMergeAcrossAccounts(group, person));
    if (match === undefined) {
      groups.push({
        id: `${person.accountId}:${person.personId}`,
        name: person.name,
        email: person.email,
        initials: person.initials,
        tint: person.tint,
        avatarUrl: person.avatarUrl,
        presence: person.presence,
        lastMs: person.lastMs,
        targets: [toTarget(person)],
        accounts: new Set([person.accountId]),
      });
      continue;
    }
    match.email ??= person.email;
    match.avatarUrl ??= person.avatarUrl;
    match.presence = pickStrongerPresence(match.presence, person.presence);
    match.lastMs = Math.max(match.lastMs, person.lastMs);
    match.targets.push(toTarget(person));
    match.accounts.add(person.accountId);
  }
  return groups
    .toSorted((a, b) => b.lastMs - a.lastMs || a.name.localeCompare(b.name))
    .map(({ accounts: _accounts, lastMs: _lastMs, ...option }) => option);
}
