import { CHAT_SOURCES } from "@airdust/shared/accounts/chatSources";

/** The chat apps, to be put inside `source IN (…)`. */
export const CHAT_SOURCES_SQL = CHAT_SOURCES.map((source) => `'${source}'`).join(", ");
