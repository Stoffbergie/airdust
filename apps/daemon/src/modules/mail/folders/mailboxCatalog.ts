import type { MailFolderKind } from "@airdust/contracts";

import { decodeUrlSegment, isInboxPath } from "../sync/mailPaths.ts";

/** One mailbox of a mail account, with the job Apple Mail uses it for. */
export interface CatalogMailbox {
  readonly rowId: number;
  readonly url: string;
  readonly accountId: string;
  readonly path: ReadonlyArray<string>;
  readonly role: MailFolderKind;
}

const GMAIL_ROOTS = new Set(["[gmail]", "[google mail]"]);

/** Gmail's name for its archive. Elsewhere a folder called "Todos" is just a folder. */
const GMAIL_ALL_MAIL_NAMES = new Set([
  "all mail",
  "alle nachrichten",
  "todos",
  "todos os e-mails",
  "tous les messages",
  "tutti i messaggi",
  "todo o correio",
  "alle berichten",
  "alle e-mails",
  "alla mejl",
  "alla mail",
  "all e-post",
  "kaikki viestit",
  "wszystkie",
  "вся почта",
  "すべてのメール",
]);

/** Mailbox names mail accounts use for their archive in different languages, in the order tried. */
export const ARCHIVE_MAILBOX_NAMES = [
  "Archive",
  "Archives",
  "Archiv",
  "Archief",
  "Argief",
  "Archivo",
  "Archivio",
  "Arquivo",
  "Arkiv",
] as const;

const NAMES_BY_ROLE: Partial<Record<MailFolderKind, ReadonlyArray<string>>> = {
  archive: [
    ...ARCHIVE_MAILBOX_NAMES.map((name) => name.toLowerCase()),
    "archivos",
    "arkisto",
    "archiwum",
    "архив",
    "アーカイブ",
  ],
  trash: [
    "trash",
    "bin",
    "deleted messages",
    "deleted items",
    "papierkorb",
    "gelöschte elemente",
    "gelöschte objekte",
    "corbeille",
    "éléments supprimés",
    "papelera",
    "elementos eliminados",
    "lixeira",
    "lixo",
    "itens excluídos",
    "cestino",
    "posta eliminata",
    "elementi eliminati",
    "prullenbak",
    "verwijderde items",
    "papperskorgen",
    "borttagna objekt",
    "papirkurv",
    "slettede elementer",
    "roskakori",
    "poistetut",
    "kosz",
    "elementy usunięte",
    "корзина",
    "удаленные",
    "удалённые",
    "ゴミ箱",
    "ごみ箱",
    "削除済みアイテム",
  ],
  junk: [
    "junk",
    "junk email",
    "junk e-mail",
    "junk-e-mail",
    "bulk",
    "bulk mail",
    "spam",
    "courrier indésirable",
    "courriers indésirables",
    "correo no deseado",
    "lixo eletrônico",
    "posta indesiderata",
    "ongewenste e-mail",
    "skräppost",
    "søppelpost",
    "uønsket e-mail",
    "uønsket e-post",
    "roskaposti",
    "wiadomości-śmieci",
    "спам",
    "нежелательная почта",
    "迷惑メール",
  ],
  sent: [
    "sent",
    "sent messages",
    "sent items",
    "sent mail",
    "gesendet",
    "gesendete elemente",
    "gesendete objekte",
    "envoyés",
    "messages envoyés",
    "éléments envoyés",
    "enviados",
    "elementos enviados",
    "itens enviados",
    "e-mails enviados",
    "inviati",
    "posta inviata",
    "elementi inviati",
    "verzonden",
    "verzonden items",
    "verzonden berichten",
    "skickat",
    "skickade objekt",
    "sendt",
    "sendte mails",
    "sendt e-post",
    "lähetetyt",
    "lähetetyt viestit",
    "wysłane",
    "отправленные",
    "送信済みメール",
    "送信済みアイテム",
  ],
  drafts: [
    "draft",
    "drafts",
    "entwürfe",
    "brouillons",
    "borradores",
    "rascunhos",
    "bozze",
    "concepten",
    "utkast",
    "kladder",
    "luonnokset",
    "wersje robocze",
    "kopie robocze",
    "черновики",
    "下書き",
  ],
};

const ROLE_BY_NAME: ReadonlyMap<string, MailFolderKind> = new Map(
  Object.entries(NAMES_BY_ROLE).flatMap(([role, names]) =>
    names.map((name) => [name, role as MailFolderKind] as const),
  ),
);

function normalisedName(name: string): string {
  return name.normalize("NFC").toLowerCase();
}

function isGmailRoot(path: ReadonlyArray<string>): boolean {
  return GMAIL_ROOTS.has(normalisedName(path[0] ?? ""));
}

/** Gmail keeps its own mailboxes below `[Gmail]`; a label the user named "Archive" is just a label. */
function gmailRole(names: ReadonlyArray<string>): MailFolderKind {
  const [, name = ""] = names;
  if (names.length !== 2 || !isGmailRoot(names)) return "mailbox";
  return GMAIL_ALL_MAIL_NAMES.has(name) ? "archive" : (ROLE_BY_NAME.get(name) ?? "mailbox");
}

/**
 * The folder a server keeps everything besides the inbox in, such as "Mail" in "Mail/Sent". One
 * without sent mail is the user's own.
 */
function findServerPrefix(paths: ReadonlyArray<ReadonlyArray<string>>): string | undefined {
  const others = paths.filter((path) => !isInboxPath(path.join("/")));
  const roots = new Set(others.map(([root = ""]) => normalisedName(root)));
  const [root = ""] = roots;
  const holdsSentMail = others.some(
    ([, name = "", ...rest]) =>
      rest.length === 0 && ROLE_BY_NAME.get(normalisedName(name)) === "sent",
  );
  return roots.size === 1 && !ROLE_BY_NAME.has(root) && holdsSentMail ? root : undefined;
}

/** Besides an inbox, only a top-level mailbox has a job, or one right below what holds them all. */
function mailboxRole(
  path: ReadonlyArray<string>,
  { isGmail, prefix }: { readonly isGmail: boolean; readonly prefix: string | undefined },
): MailFolderKind {
  if (isInboxPath(path.join("/"))) return "inbox";
  const names = path.map(normalisedName);
  if (isGmail) return gmailRole(names);
  const isHeld = names[0] === "inbox" || names[0] === prefix;
  const hasJob = names.length === 1 || (names.length === 2 && isHeld);
  return (hasJob ? ROLE_BY_NAME.get(names.at(-1) ?? "") : undefined) ?? "mailbox";
}

/** Splits `imap://<account>/%5BGmail%5D/All%20Mail` into its account and folder path. */
export function parseMailboxUrl(
  url: string,
): { readonly accountId: string; readonly path: ReadonlyArray<string> } | undefined {
  const match = /^([a-z0-9+.-]+):\/\/([^/]+)\/(.+)$/i.exec(url);
  if (match?.[2] === undefined || match[3] === undefined) return undefined;
  if (match[1]?.toLowerCase() === "local") return undefined;
  const account = decodeUrlSegment(match[2]);
  return {
    accountId: account.includes("@") ? `mail:${account.toLowerCase()}` : `mail:uuid:${account}`,
    path: match[3]
      .split("/")
      .filter((segment) => segment.length > 0)
      .map((segment) => decodeUrlSegment(segment).replace(/\.mbox$/i, "")),
  };
}

/** Places every mailbox in its account and gives it its role, leaving out the ones on this Mac. */
export function buildMailboxCatalog(
  rows: ReadonlyArray<{ readonly rowId: number; readonly url: string }>,
): Array<CatalogMailbox> {
  const mailboxes = rows.flatMap((row) => {
    const parsed = parseMailboxUrl(row.url);
    return parsed === undefined ? [] : [{ ...row, ...parsed }];
  });
  return [...Map.groupBy(mailboxes, ({ accountId }) => accountId).values()].flatMap((owned) => {
    const paths = owned.map(({ path }) => path);
    const account = { isGmail: paths.some(isGmailRoot), prefix: findServerPrefix(paths) };
    return owned.map((mailbox) => ({ ...mailbox, role: mailboxRole(mailbox.path, account) }));
  });
}

/** Whether these are the mailboxes of a Gmail account, where a folder is a label. */
export function isGmailAccount(mailboxes: ReadonlyArray<CatalogMailbox>): boolean {
  return mailboxes.some((mailbox) => isGmailRoot(mailbox.path));
}

/** Whether a mailbox only holds other mailboxes, as `[Gmail]` does. */
export function isContainerMailbox(mailbox: CatalogMailbox): boolean {
  return mailbox.path.length === 1 && isGmailRoot(mailbox.path);
}
