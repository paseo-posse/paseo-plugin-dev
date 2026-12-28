# paseo-plugin-dev

A dev Paseo daemon for each worktree of a [Paseo](https://paseo.sh) plugin. The plugin is installed
from the worktree and opens on its own fixtures, so you can try a change without reloading
anything in your main Paseo.

You need Paseo 0.22.3 or later, its `paseo` CLI and Node 22.13 or later. It has been tried on macOS.

## Add it to a plugin

1. Install it from Git, pinned to a tag:

   ```bash
   npm install --save-dev github:paseo-posse/paseo-plugin-dev#v0.1.0
   ```

2. Add `.paseo-dev/` to `.gitignore`. Exclude it in `tsconfig.json` and your lint config too:
   it holds the fixture and generated code, which ESLint reports errors in.
3. Write an executable [fixture script](#the-fixture) at `dev/fixture`.
4. Add this to `paseo.json`:

   ```json
   {
     "worktree": {
       "setup": ["npm ci", "npx --no paseo-plugin-dev setup"],
       "teardown": "npx --no paseo-plugin-dev teardown"
     },
     "scripts": {
       "dev-daemon": { "type": "service", "command": "npx --no paseo-plugin-dev run" }
     }
   }
   ```

Creating a worktree in Paseo then sets up its dev daemon. Start `dev-daemon` from the **Scripts**
menu when you want it, and open its URL. Paseo picks a
new port each time the service starts, so use the new URL rather than an old tab. A new URL can ask
again whether to allow the plugin.
Archiving the workspace stops the daemon and removes it with the worktree.

[`example/`](example) is a small plugin with all of this in place.

## Commands

Run them with `npx --no paseo-plugin-dev <command>`, anywhere in the plugin's worktree. `--no` stops
npx from fetching a package of that name when the kit isn't installed.

| Command | What it does |
| --- | --- |
| `setup` | Makes the dev daemon, installs the plugin, runs the fixture and stops the daemon again. Does nothing if that's already done; starts over if the last try failed. |
| `run` | Runs the dev daemon in the foreground on `$PASEO_PORT`, or on its last port without one. |
| `reset` | Deletes the dev daemon's data and sets it up again. Refuses while the daemon runs. |
| `status` | Says whether the daemon is being set up, stopped or running, its URL and the plugin's state. |
| `teardown` | Stops the dev daemon if it's still running. A problem is only a warning, so it never blocks an archive. |

After an edit, load it into the running dev daemon:

```bash
paseo --home "$PWD/.paseo-dev" plugin reload <plugin id>
```

From Paseo 0.23, an open page stops the plugin and asks again whenever its client code has changed.
**Allow** runs the new code. **Don't allow**, or closing the prompt, blocks the plugin in that
browser, later versions included, until you allow it again under **Plugins**.

To skip the prompts while you work on the UI, open the dev daemon's URL in a browser and turn on
**Settings → General → Run plugins without asking** there. Don't turn it on in your main Paseo app:
it covers every host that app connects to, not just the dev one. The browser saves it per URL, so
turn it on again when the port changes.

`reset` keeps the daemon's server id and keys. With new ones, the phone app and open browser tabs
that know the old daemon get stuck.

## The fixture

The fixture script sets up what the plugin needs to show: usually a small Git repo, registered as a
project with a workspace. It can be in any language.

- It lives at `dev/fixture` and must be executable. For another path, set it in `package.json`:
  `"paseo-plugin-dev": { "fixture": "scripts/fixture.mjs" }`.
- It runs on `setup` and `reset`, with the plugin installed and the dev daemon running.
- It runs in the plugin's root folder.
- `$FIXTURE_DIR` is a new, empty folder for its files. Write only there.
- `paseo` commands in it reach the dev daemon, through `$PASEO_HOME`. No other `PASEO_*` variable is
  set. Don't pass `--host` or `--home`.
- A non-zero exit fails the setup.

## What keeps your main Paseo safe

- The dev daemon's home is always `.paseo-dev/` in the plugin's worktree. The kit refuses it when it
  is a symlink or the main home.
- Every inherited `PASEO_*` variable is dropped, since Paseo's hooks and terminals pass on the main
  daemon's.
- It never uses port 6767.
- It stops a process only when that process was already running as the dev daemon's supervisor when
  the daemon recorded its pid. A leftover pid file, or one copied from another worktree, is ignored.
- The dev daemon doesn't connect to Paseo's relay. It does use your real agent logins, so an agent
  you run in it costs tokens.
- Dictation and voice mode are off in the dev daemon, so it neither downloads speech models nor
  touches your main Paseo's copy.

## The agent skill

The skill teaches a coding agent the edit, reload and check loop. In Claude Code:

```bash
claude plugin marketplace add paseo-posse/paseo-plugin-dev
claude plugin install paseo-plugin-dev@paseo-plugin-dev --scope project
```

For other agents, copy `skills/paseo-plugin-dev/` to where they read skills.

## Work on the kit

`npm test` runs the unit tests. They use a stand-in for the `paseo` CLI and start no daemon.
