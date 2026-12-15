// @effect-diagnostics globalConsole:off
import * as Schema from "effect/Schema";

import { AccountId, ActionGroup, SendPolicy, SourceKind } from "@airdust/contracts";
import { toAccountIndexKey } from "@airdust/shared/accountKey";

const decodeAccountId = Schema.decodeSync(AccountId);

/** Scaffold entrypoint for `airdustd`; daemon services land in Phase 1. */
export function describeDaemonScaffold(): {
  readonly sources: ReadonlyArray<string>;
  readonly groups: ReadonlyArray<string>;
  readonly sendPolicies: ReadonlyArray<string>;
  readonly sampleIndexKey: string;
} {
  return {
    sources: SourceKind.literals,
    groups: ActionGroup.literals,
    sendPolicies: SendPolicy.literals,
    sampleIndexKey: toAccountIndexKey(decodeAccountId("mail:scaffold")),
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(describeDaemonScaffold()));
}
