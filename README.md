# claude-tabs (`ccx`)

**English** · [Tiếng Việt](README.vi.md)

Many Claude Code accounts on one Mac. Each account is a profile with its own `CLAUDE_CONFIG_DIR`, all profiles share memory, settings and skills, you see the 5-hour / 7-day usage of every account at once, and you switch accounts per terminal tab or machine-wide.

> **Not an official Anthropic tool.** ccx is a personal project, not affiliated with or endorsed by Anthropic. It relies on Claude Code internals (an undocumented usage API, how logins are stored in the Keychain), so it may break when Claude Code updates. Use it with **your own** accounts only, never to share accounts with other people, and follow [Anthropic's terms](https://www.anthropic.com/legal/consumer-terms).

macOS only (logins live in the Keychain). Requires Node ≥ 20 and Claude Code installed (`claude` on your PATH).

The interface is in Vietnamese when `LANG` starts with `vi` and in English otherwise. Force a language with `export CCX_LANG=en` (or `vi`) in `~/.zshrc`.

## Install

```bash
npm install -g claude-tabs
echo 'eval "$(ccx init zsh)"' >> ~/.zshrc   # claude() and cx functions
exec zsh
ccx add work                                 # add a second account (logs in through the browser)
```

The account you already use (`~/.claude`) is available as `main` and is left untouched.

With Starship, add this to `~/.config/starship.toml` to show the profile on the right of the prompt (`right_format` must come before the first `[...]` table; the zsh functions update `CCX_SHOW` before every prompt). Without Starship, ccx sets `RPROMPT` itself (turn off with `CCX_RPROMPT=0`).

```toml
right_format = "${env_var.CCX_SHOW}"

[env_var.CCX_SHOW]
format = "[\\[claude:$env_value\\]]($style)"
style = "dimmed"
```

Menu bar (optional): install [SwiftBar](https://github.com/swiftbar/SwiftBar), then copy the plugin into your SwiftBar plugin folder (npm does not keep the executable bit, hence `chmod`):

```bash
cp "$(ccx init swiftbar)" "<SwiftBar plugin folder>/ccx.30s.sh" && chmod +x "<SwiftBar plugin folder>/ccx.30s.sh"
```

Statusline (optional): set `statusLine.command` in `~/.claude/settings.json` to `ccx statusline`.

VS Code extension (optional): `ccx vscode install` (see [VS Code](#vs-code)).

## Usage

| Command | What it does |
|---|---|
| `ccx add work` | add a **new** account: create profile `~/.ccx/profiles/work`, link shared items, log in through a private browser window (`--email`, `--sso` passed to the login). If that account is already in another profile, the login is not kept (no error, the profile stays as it was) |
| `ccx login work` / `ccx logout work` | log a profile in again or switch its account / log out but keep the profile (works for `main` too) |
| `ccx list` | profiles, email, plan, token state (★ default, ● this tab) |
| `cx work` / `cx` / `cx -` | pin an account to **this tab** / show / unpin |
| `ccx use work` / `ccx use --auto` | change the default for unpinned tabs and new terminals |
| `ccx tab work` | open an iTerm2 tab (or a Terminal window) pinned to `work` |
| `ccx run team -- -p "…"` | run `claude` once with another account |
| `ccx usage [--refresh] [--json]` | usage of every account; `--refresh` renews expired tokens |
| `ccx refresh team` | renew a token (sends one tiny Haiku prompt) |
| `ccx memory` | memory of the current folder and which profiles share it |
| `ccx mcp [sync \| rm <server>]` | user-scope MCP servers of every profile; `sync` copies each one to the profiles that lack it, `rm` removes one everywhere |
| `ccx doctor [--fix] [--prune-keychain]` | check symlinks, split memory, orphaned Keychain entries |
| `ccx remove work` | delete a profile, its Keychain login and its VS Code folder bindings; shared items stay |
| `ccx uninstall` | remove ccx completely: every profile and login, the VS Code wrapper, `~/.ccx` (`~/.claude` stays; `--logout-main` also logs out `main`) |
| `ccx vscode install` / `use work` / `status` | make the Claude Code VS Code extension follow ccx, bind an account to a folder |

The account for a tab is picked in this order: the tab's `CCX_PROFILE` (`cx`) → `~/.ccx/current` (`ccx use`) → `main` (`~/.claude`).

## VS Code

`ccx vscode install` copies a small shell wrapper to `~/.ccx/vscode-wrapper.sh` and points the extension's `claudeCode.claudeProcessWrapper` user setting at it (the settings file is backed up to `~/.ccx/backups/` first). It only touches editors that have the Claude Code extension (VS Code, Insiders, Cursor, Windsurf, VSCodium; `--all` for the rest), never rewrites a `settings.json` that contains comments, and leaves another wrapper alone unless you pass `--force`.

Every time the extension starts `claude`, the wrapper picks the account from the workspace folder:

1. the closest folder bound with `ccx vscode use <name>` (run inside the project, or `--dir <folder>`; `ccx vscode use -` unbinds),
2. the machine default (`ccx use`),
3. `main`.

The extension does not inject a login of its own, so the new session really runs as that account. Changes apply to sessions opened afterwards. `ccx vscode status` shows what the current folder uses; `ccx vscode uninstall` removes the setting.

## GitHub accounts (optional)

Platforms are independent: `ccx <cmd>` (or `ccx claude <cmd>`) manages Claude accounts, `ccx github <cmd>` manages GitHub accounts. Nothing GitHub-related happens until you run `ccx github add`.

```sh
ccx github add work --login my-work-login   # reuse a login already in `gh auth status`
ccx github add bine                         # or log in a new one in the browser
```

Logins stay in gh's own store (gh ≥ 2.40). ccx installs small `git`/`gh` shims in `~/.ccx/bin` that pick the account on every call, so one Claude session can work in repos of different accounts. They set the gh token, the git HTTPS credential, the commit author and, with `--ssh-key`, the SSH key. No token is exported into your shell.

Four ways to pick an account. You need only one; when several match, the first wins:

1. `cx github <name>` — pinned to this terminal tab (`cx github -` unpins)
2. `ccx github bind <name> [dir]` — a folder and everything under it
3. `ccx github owners <name> +org` — repos whose `origin` owner belongs to exactly one account (set automatically to the login and its orgs)
4. `ccx github use <name>` — machine default

`ccx github which` shows the account a folder uses and why. When nothing matches, git and gh run unchanged.

A GitHub MCP server gets `GITHUB_PERSONAL_ACCESS_TOKEN` for the folder where `claude` was started; it does not follow later `cd`s.

## Login window

`ccx add` and `ccx login` open the claude.ai sign-in page in a **private window** (Edge InPrivate, Chrome/Brave Incognito, Firefox Private Window), so the account already signed in to your everyday browser is never picked by mistake. The default browser is used when it can do this from the command line; otherwise Chrome, Edge, Brave, then Firefox. Choose with `--browser chrome|edge|brave|firefox`, use `--browser default` for a normal window, or `--browser none` to only print the link. `CCX_BROWSER` sets the default. (ccx does this by setting `BROWSER` for `claude auth login`.)

## How it works

- Each profile is a folder `~/.ccx/profiles/<name>` used as `CLAUDE_CONFIG_DIR`. The login (Keychain entry) and `.claude.json` are per profile.
- `settings.json`, `CLAUDE.md`, `skills/`, `plugins/`, `agents/`, `commands/`, `output-styles/`, `projects/` (memory and session history) and `plans/` are symlinks to `~/.claude`, so memory written by one account is visible to all of them.
- MCP servers added with `claude mcp add -s user` live in each profile's own `.claude.json`, so they are not shared by the symlinks. `ccx mcp sync` copies only the `mcpServers` key between profiles (a server with different configs in two profiles is left alone); local-scope servers and claude.ai connectors are not synced, and OAuth servers may need `/mcp` → Authenticate once per profile. Plugin MCP servers are already shared through `plugins/`.
- Usage comes from the endpoint Claude Code's own `/usage` calls, cached for 60 seconds in `~/.ccx/usage-cache.json` (percentages only, never tokens).
- ccx never refreshes tokens itself (refresh tokens rotate); it asks `claude` to do it.

## Limits

- **The desktop app (Code tab) does not follow ccx.** The app injects its own login into its sessions; switch accounts by signing out/in inside the app. Memory is still shared because the app uses `~/.claude`.
- A running `claude` session keeps the account it started with.
- Shell integration is zsh only.

## Development

```bash
npm install
npm test           # node:test, runs src/*.ts directly (Node ≥ 23.6)
npm run typecheck
npm run build      # dist/ (npm pack builds automatically)
npm link           # try the ccx command from this folder
```

## License

MIT
