# Security

Airdust reads mail, chats and calendars, so we take a hole in it seriously.

## Report a problem

Please [report it privately](https://github.com/Stoffbergie/airdust/security/advisories/new) and not in a public issue. No GitHub account? Write to `dirk@stoffberg.dev`. Tell us which version you use, what somebody could do with it, and how to see it happen. Use made-up messages in your example.

You get an answer, and credit in the release notes if you want it.

## Which versions get fixes

Only the [latest release](https://github.com/Stoffbergie/airdust/releases/latest).

## What counts

- Reading or sending messages without the owner's permission
- An assistant or script getting more than its connection allows
- Sign-ins, tokens or messages that leave the Mac or end up in a log
- A mail or message that runs code or loads something it should not

How access is meant to work is in [Architecture](docs/ARCHITECTURE.md).
