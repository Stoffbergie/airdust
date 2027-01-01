# Modules of the daemon

One folder per app or subject. The window has the same names in `apps/web/src/modules/`.

| I'm looking for …                              | It is in                                                               |
| ---------------------------------------------- | ---------------------------------------------------------------------- |
| reading mail                                   | `mail/reading/`, `mail/sync/`                                          |
| sending a mail                                 | `outbox/mail/` makes it, `mail/sending/` hands it to Apple Mail        |
| sending, editing or reacting in Teams or Slack | `teams/messages/`, `slack/messages/`                                   |
| sending in WhatsApp                            | `whatsapp/window/`                                                     |
| what waits to be sent, and undo                | `outbox/`                                                              |
| signing in to Teams or Slack                   | `teams/signIn/`, `slack/signIn/`                                       |
| the inbox, snoozing and the unread number      | `inbox/`                                                               |
| who read a chat                                | `chat/reading/`                                                        |
| events, invites and meetings                   | `calendar/`; on their way out `outbox/calendar/`                       |
| Teams calls                                    | `teams/calls/`                                                         |
| notes and reminders                            | `notes/`, `reminders/`                                                 |
| search                                         | `search/`                                                              |
| what an agent may see or ask                   | `agents/scoped/`, `agents/localAccess/`                                |
| what is announced                              | `notifications/`                                                       |
| a question to the database                     | `store/` in the module of its subject; for search, in `search/` itself |

An app (`mail`, `calendar`, `notes`, `reminders`, `slack`, `teams`, `whatsapp`) is private: ask it through `appModules.ts`. Only its `store/` is open.
