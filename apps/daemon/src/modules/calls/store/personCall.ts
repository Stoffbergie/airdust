import type { ChatPersonView, ChatSourceId } from "@airdust/contracts";
import { nameCallSignIn } from "@airdust/shared/accounts/accountKey";

import { parseJsonSafe } from "../../../store/queryRows.ts";
import { getChatApp } from "../../appModules.ts";
import type { ChatContainerMeta } from "../../chat/list/chatContainerMeta.ts";

/** The chat with someone, as Teams or Slack knows it. */
export interface DirectMessageRow {
  readonly external_id: string;
  readonly meta_json: string;
}

interface CallablePerson {
  readonly account_id: string;
  readonly source: ChatSourceId;
  readonly account_address: string;
  readonly account_meta: string;
  readonly personKey: string;
  readonly email: string;
}

/** Whether Airdust itself can call someone. */
function canCallInAirdust({ source, personKey }: CallablePerson): boolean {
  return getChatApp(source).calls?.canCall(personKey) === true;
}

/** Where Teams or Slack starts a call with someone, when there is a way to say who. */
function buildCallUrl(
  person: CallablePerson,
  dm: DirectMessageRow | undefined,
): string | undefined {
  if (person.source === "teams") {
    const callee = person.email || (canCallInAirdust(person) ? person.personKey : "");
    if (callee === "") return undefined;
    return `https://teams.microsoft.com/l/call/0/0?users=${encodeURIComponent(callee)}`;
  }
  if (person.source !== "slack" || dm === undefined) return undefined;
  const account = parseJsonSafe<{ readonly teamId?: string }>(person.account_meta, {});
  const { workspaceTeamId } = parseJsonSafe<ChatContainerMeta>(dm.meta_json, {});
  const teamId = workspaceTeamId ?? account.teamId;
  return teamId && `https://app.slack.com/huddle/${teamId}/${dm.external_id}`;
}

/** How to call someone, and whether Airdust can do that itself. */
export function describePersonCall(
  person: CallablePerson,
  dm: DirectMessageRow | undefined,
): Pick<ChatPersonView, "callUrl" | "callAccountId" | "callSignIn"> {
  const { account_id: id, source, account_address: address } = person;
  return {
    callUrl: buildCallUrl(person, dm),
    callAccountId: canCallInAirdust(person) ? id : undefined,
    callSignIn: nameCallSignIn({ id, source, address }),
  };
}
