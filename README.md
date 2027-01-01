<p align="center">
  <a href="https://airdust.stoff.dev"><img src="docs/images/banner.jpg" alt="Airdust. All of it, gathered. Mail, Teams, Slack, WhatsApp and Calendar beside a ball of dust." width="100%"></a>
</p>

<h1 align="center">Airdust</h1>

<p align="center">
  One inbox for your mail, chats and calendar, built around the apps already on your Mac.
</p>

<p align="center">
  <a href="https://github.com/Stoffbergie/airdust/releases/latest/download/Airdust-arm64.dmg"><b>Download for Mac</b></a>
  &nbsp;·&nbsp;
  <a href="https://airdust.stoff.dev">Website</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/Stoffbergie/airdust/releases">Releases</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/Stoffbergie/airdust/issues/new/choose">Report a problem</a>
</p>

Someone sent you the address. Was it an email, a Teams chat or Slack? Airdust puts all of it in one list, so you can stop checking three apps to find out.

It uses the apps and sign-ins you already have. There is no Airdust account, and no server of ours in between.

<p align="center">
  <img src="docs/images/inbox.jpg" alt="The Airdust inbox in dark: mail, Teams messages, an invitation and reminders in one list, with an open mail beside it." width="100%">
</p>

## What it does

- **One inbox.** Mail, direct messages, mentions, invitations and reminders, in the order they came in. Answer right there, from the same account it came in on.
- **Settle it.** Done with a message? It leaves your list and stays safe in its own app. If they write again, it comes back.
- **One search.** Type a word you remember. You don't have to remember which app it was in.
- **See the clash.** An invitation shows what else you have at that time before you say yes.
- **Your look.** Five themes, light or dark, and a keyboard shortcut for nearly everything.

<p align="center">
  <img src="docs/images/calendar.jpg" alt="The Airdust calendar in dark, with a week of meetings from work, personal and Teams calendars." width="100%">
</p>

## Which apps

| App                           | What you need on your Mac                        |
| ----------------------------- | ------------------------------------------------ |
| Mail                          | Your accounts in Apple Mail, Gmail included      |
| Microsoft Teams               | The Mac app, signed in                           |
| Slack                         | The Mac app, signed in                           |
| Calendar, Notes and Reminders | Nothing extra, Airdust reads the ones from Apple |
| WhatsApp                      | The Mac app, signed in, and Accessibility access |

New WhatsApp messages come in while its app is running, so Airdust starts it again in the background when it is closed. Sending, reactions and marking a chat as read happen in that app out of sight, for which macOS asks to give Airdust Accessibility access.

Airdust is independent. Apple, Microsoft, Slack and WhatsApp did not make it or check it. If your company limits which apps you may use, ask them first.

## Install

You need a Mac with Apple silicon (M1 or newer) on macOS 14 or later.

1. [Download Airdust](https://github.com/Stoffbergie/airdust/releases/latest/download/Airdust-arm64.dmg), drag it to your Applications and open it.
2. Turn on Full Disk Access when it asks. macOS keeps Mail, Notes and the WhatsApp messages locked, and this is the only switch that opens them.
3. Pick the accounts you want to see, and allow your calendar.

Sending is off until you turn it on.

To remove Airdust, drag it to the Trash and restart your Mac, which also stops the part that syncs in the background. Your messages stay in `~/Library/Application Support/Airdust` until you delete that folder, and `~/.airdust-dev` too if a very early version left it. Nothing changes in your other apps.

## Where your messages go

Airdust keeps its copy on your Mac. To stay up to date and to send, it talks straight to services like Teams and Slack. None of it passes through a server of ours, and you can read all of the code here to check.

The one thing that does reach us is feedback you choose to send from the app. That is what you type, a picture of the window, any pictures you add, and technical details about your Mac, your inbox and what Airdust just did, without names or messages. Airdust covers names and messages in its picture, but look it over: you can cover more or leave it out. The form sums up what it sends, and saves the full report for you if you want every detail. If you later say a problem still happens, Airdust sends fresh technical details with it.

## For assistants and scripts

Airdust comes with a command line tool and an MCP server, so an assistant such as Claude or Codex can look things up in the accounts you pick. You choose for each connection whether it can read, also write drafts and add or change calendar events for you to approve, or also send messages and invites by itself, to anyone. You get a minute to stop each one, or less if you choose so in Settings. Reading is the default, and Airdust asks you to confirm before a connection works. What an assistant reads goes to the company behind it. How the limits work is in [Architecture](docs/ARCHITECTURE.md).

## Build it yourself

You need Node 26, pnpm, and Rust for the command line tool. This runs Airdust in your browser with made-up people and messages. It never touches your own.

```bash
pnpm install
export AIRDUST_MODE=fake AIRDUST_DATA_DIR=~/.cache/airdust-readme AIRDUST_PORT=4328
node apps/daemon/src/bin.ts
```

Then, in a second terminal:

```bash
export AIRDUST_DATA_DIR=~/.cache/airdust-readme AIRDUST_PORT=4328
pnpm --filter @airdust/web dev
```

[CONTRIBUTING.md](CONTRIBUTING.md) has the checks to run before a pull request.

| Read more                            |                                                    |
| ------------------------------------ | -------------------------------------------------- |
| [Architecture](docs/ARCHITECTURE.md) | How the app, its background service and store fit  |
| [Technology](docs/TECH_STACK.md)     | What it is built with, and why                     |
| [Design](docs/DESIGN.md)             | How it looks and behaves                           |
| [Style guide](docs/STYLE_GUIDE.md)   | The rules the code follows, all checked by machine |
| [Roadmap](docs/ROADMAP.md)           | The order it is being built in                     |

## License

[MIT](LICENSE). The icons come from Reicon, with drawings from Solar Icons by 480 Design ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)) and Zappicon: see the [third party notices](apps/web/public/third-party-notices.txt).
