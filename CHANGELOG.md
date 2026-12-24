# Changelog

## 0.1.4 · 2026-12-24

### Improved

- **The self-check runs on accounts that work and shows a separate result for each agent, and the update card names what did not pass.**
- The update and star cards sit in the corner and no longer cover the chat’s scrollbar.
- All six effort levels fit in the model picker, and the Smart compact menu stays above the preview.
- Clearer English texts, and Ukrainian texts that use the same terms everywhere.

### Fixed

- **Adding a Claude account works with both addresses of Claude’s sign-in page.**
- **Libraries with known security problems are updated.**
- A link to a page inside a GitHub repository is no longer taken for the repository itself.

## 0.1.3 · 2026-12-23

### New

- **Moly updates itself: it looks for a new release every hour, downloads it and installs it when you restart or quit.**
- **One card at the bottom right offers Moly, Claude Code and Codex updates, each with a Later button, and shows what’s new in Moly.**
- **Update Claude Code or Codex while agents work: their sessions restart on the new version and continue.**
- A new app icon.
- After you connect a GitHub account, Moly asks for a GitHub star, and asks again every few days until one is given.

### Improved

- Long text in choice menus wraps onto the next line instead of scrolling sideways.

### Fixed

- A Claude Code or Codex update that Moly found is no longer forgotten when Moly restarts.
- A pin on the preview takes its picture only after the page has finished drawing.
- Creating a git repository works inside a session.

## 0.1.2 · 2026-12-23

### New

- **Moly is ready to install: a signed and notarized download for Mac, and a signed installer for Windows.**

## 0.1.1 · 2026-12-22

### New

- **Moly Lab is now called Moly, and it keeps using your existing data and saved keys.**
- **When a check is stuck, run it again, skip the step or close the item; a skip can be undone and a closed item reopened.**
- Rename a project in its settings; its folder keeps its name.

### Improved

- Each check shows whether it is waiting, sent no report or its session lost contact.
- When a session loses its work-flow tools, Restore brings them back.
- A local file link opens in Safari or Microsoft Edge when the default app for web links is not a browser.

### Fixed

- A reply you are writing on the Board stays while its session still asks the same question.
- Work already being checked is still checked to the end when you turn checks off.
- A pin on the preview takes its picture again when the preview was resized meanwhile.
- On a Mac, processes an agent leaves running in the background end with its session.

## 0.1.0 · 2026-12-18

- First public release.
- Spaces: projects grouped with their own accounts, tools and settings.
- Every task runs in its own git worktree, with Claude Code, Codex and Grok side by side.
- One board shows every session: working, waiting for you or done, and the files each one changed.
- Several Claude and ChatGPT accounts per agent, with usage shown and an optional switch when one reaches its limit.
- An orchestrator that plans goals into tasks, hands them to agents, runs review checks and merges the result.
- Skill flows: review steps a task passes before it is done.
- A skills library with packs, presets, usage and a git backup.
- Linear, Jira and GitHub: tickets, issues and pull requests next to the work.
- A live preview of your web app with a picker that sends what you point at to the agent.
- Image, video and audio generation through Higgsfield.
- English, Spanish, French, Ukrainian and Russian.
- macOS on Apple silicon; a Windows installer built from source.
