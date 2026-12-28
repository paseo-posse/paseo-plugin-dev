---
name: paseo-plugin-dev
description: Try and check changes to a Paseo plugin in its worktree's own dev daemon, using the paseo-plugin-dev kit. Use when editing, reloading, debugging or looking at the UI of a Paseo plugin whose package.json lists paseo-plugin-dev, when its fixture needs changing or resetting, or when adding the kit to a plugin.
---

# Paseo plugin dev daemon

Each worktree of the plugin has its own Paseo daemon, with its home in `.paseo-dev/`. The plugin in
it runs from the worktree. The main daemon (`~/.paseo`, port 6767) runs the user's agents, including
you: never reload, restart, stop or install anything in it to try a change.

Run `paseo` commands outside a command sandbox if they fail with a permission error.

## Start it

1. Run `npx --no paseo-plugin-dev status`.
2. If it says `Setting up`, Paseo's worktree hook is still at it: wait and run `status` again. If it
   says `Not set up`, run `npx --no paseo-plugin-dev setup`.
3. If the daemon is stopped, start its service. Use Paseo's `list_workspace_scripts` and
   `start_workspace_script` tools with this workspace's ID, or
   `paseo script start dev-daemon --workspace <id>`. That one command goes to the main daemon, which
   runs the service. The script's name is in `paseo.json`.
4. Run `status` again until it shows the plugin `running`, and take the URL from it.

## Edit, reload, check

1. Edit the plugin in the worktree, then run its typecheck.
2. Reload it in the dev daemon, always with `--home`:

   ```bash
   paseo --home "$PWD/.paseo-dev" plugin reload <plugin id>
   ```

   Without `--home`, the command reaches the main daemon. From Paseo 0.23, an open page asks for
   approval again before it runs changed client code (see step 4).
3. Confirm with `npx --no paseo-plugin-dev status`. If the plugin didn't start, read
   `paseo --home "$PWD/.paseo-dev" plugin logs <plugin id>`.
4. For a UI change, open the URL in a browser and look. The page asks whether to allow the plugin on
   the first visit and, from Paseo 0.23, after each reload that changed its client code. Until
   someone allows it, the new code isn't running. Leave the prompt to the user, unless they have said
   you may answer it. Don't close it: like **Don't allow**, that blocks the plugin in that browser. A
   blocked plugin gets no more prompts, and its new code doesn't run, until the user allows it again
   under **Plugins**. `status` can still say `running`.

   If the prompts get in the way, suggest that the user turns on **Settings → General → Run plugins
   without asking** on the dev daemon's page. Never turn it on in their main Paseo app, where it
   covers every host. A new port needs it turned on again.

An agent run in the dev daemon uses the user's real login and costs tokens. Ask before running one.

## Fixtures

`dev/fixture` (or the path under `paseo-plugin-dev` in `package.json`) builds the project the dev
daemon opens on. To change what it shows, edit that script, stop the service, run
`npx --no paseo-plugin-dev reset`, and start the service again. Files under `.paseo-dev/fixture/` can be
edited freely between resets.

Never delete `.paseo-dev/` to start over: `reset` keeps the server id and keys, and without them the
phone app and open tabs get stuck.

## Add the kit to a plugin

Follow "Add it to a plugin" and "The fixture" in the kit's README
(`node_modules/paseo-plugin-dev/README.md` once installed). The plugin supplies only the fixture
script.
