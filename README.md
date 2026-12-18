# Moly Lab

Moly Lab is a calm control room for coding agents. It runs Claude Code and Codex side by side, each
task in its own git worktree, across work and personal accounts, and shows on one board which agent
is working, which one waits for you and what each one changed.

Moly Lab is early software. It is built and used daily on macOS; the Windows build is new and less
tried.

## Build it yourself

There are no published builds yet: you build Moly Lab from source on your own machine.

You need:

- A Mac with Apple silicon and an administrator account, for the macOS app. For Windows, see below.
- Node.js 22 (22.13 or newer) or 24, and git (`xcode-select --install` brings it).
- The agents you want to run, on your `PATH`: Claude Code (`npm install -g @anthropic-ai/claude-code`)
  and Codex (`npm install -g @openai/codex`).
- A Claude or ChatGPT account for them; you sign in from Moly Lab's Accounts settings. Using several
  accounts with one provider is subject to that provider's terms; that is up to you.
- Optional: the GitHub CLI `gh`, to see pull requests.

Then:

```sh
git clone https://github.com/molylab/molylab.git
cd molylab
npm ci
npm run app:install
```

`npm run app:install` builds the app and installs it as `/Applications/Moly Lab.app`, replacing a
copy that is already there. The build is signed ad hoc and, made on your Mac, is not quarantined, so
macOS opens it without a warning.

On Windows there is no install command: `npm run package:win`, run on a Mac, writes the installer
`dist/Moly-Lab-Setup-<version>-x64.exe`, with `dist/SHA256SUMS` and `dist/build.json` beside it.

## Development

- Run in development: `npm run dev`. It keeps its own profile (`Moly Lab Dev`) and agent wiring,
  apart from the installed app's; `MOLY_USER_DATA` and `MOLY_HOME` choose others.
- Run tests: `npm test`. End-to-end tests: `npm run e2e`.
- Type-check: `npm run typecheck`. Lint: `npm run lint`.
- `npm ci` turns on a pre-commit hook that runs [gitleaks](https://github.com/gitleaks/gitleaks);
  install it (`brew install gitleaks`) before you commit.

`AGENTS.md` holds the rules every change follows, for people and coding agents alike.

## Signed releases

`npm run package:release` writes a `.dmg` to `dist/release`, signed with a Developer ID
certificate, notarized by Apple and stapled. It needs a **Developer ID Application** certificate in
the login keychain (`CSC_NAME` picks one of several), a notarytool keychain profile named in
`MOLY_NOTARY_PROFILE`, and a real `node_modules` from `npm ci`; it stops before building when any of
them is missing.

When the installed copy is such a release, `npm run app:install` signs the new build the same way,
so macOS keeps the folder access it granted; without that certificate it stops and leaves the
installed copy as it was.

## License

Apache-2.0. See `LICENSE`.

Made by [Pavlo Kharmanskyi](https://github.com/kharmanskyi).
