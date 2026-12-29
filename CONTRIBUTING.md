# Contributing

Thanks for helping out. Bug reports are as welcome as code.

## Report a problem or share an idea

[Open an issue](https://github.com/Stoffbergie/airdust/issues/new/choose). Issues here are public, so leave out names, addresses and message text.

From the next release on, you can also use **Feedback** at the bottom left of the app. That goes to us privately, and shows you what is sent.

Found a security problem? Follow [SECURITY.md](SECURITY.md) instead.

## Change the code

For anything bigger than a small fix, open an issue first, so nobody builds the wrong thing.

1. Start Airdust with made-up data, as described in the [README](README.md#build-it-yourself). Never develop against your own mail, chats or calendar.
2. Read [Architecture](docs/ARCHITECTURE.md) before you change the background service, and [Design](docs/DESIGN.md) before you change the look.
3. Keep a pull request to one thing. If it changes the look, add a picture from before and after.
4. Write commit messages as [conventional commits](https://www.conventionalcommits.org), such as `fix(calendar): show the clash with an all-day event`.

Run the checks before you open the pull request:

```bash
pnpm style:check
pnpm typecheck
pnpm test
pnpm build
pnpm test:rust
```

By contributing you agree that your work is shared under the [MIT license](LICENSE).
