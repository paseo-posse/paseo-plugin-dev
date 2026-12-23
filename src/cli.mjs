import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  HOME_NAME,
  checkPort,
  devHome,
  findPluginRoot,
  freePort,
  homeState,
  isLocked,
  lockHome,
  markHome,
  savePort,
  savedPort,
  wipeHome,
  writeConfig,
} from "./home.mjs";
import { DevDaemon, run } from "./paseo.mjs";

const USAGE = `Usage: paseo-plugin-dev <command>

Run it anywhere inside a Paseo plugin's worktree.

  setup      Make the worktree's dev daemon: install the plugin, run the fixture
  run        Run the dev daemon in the foreground, on $PASEO_PORT when it is set
  reset      Rebuild the dev daemon and its fixture, keeping its identity
  status     Say whether the dev daemon is running, and where
  teardown   Stop the dev daemon if it is still running
`;
const PLUGIN_START_TIMEOUT_MS = 60_000;

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

function findFixture(root) {
  const packageFile = join(root, "package.json");
  const configured = existsSync(packageFile)
    ? readJson(packageFile)["paseo-plugin-dev"]?.fixture
    : undefined;
  const fixture = resolve(root, configured ?? "dev/fixture");
  try {
    accessSync(fixture, constants.X_OK);
  } catch {
    throw new Error(`no executable fixture script at ${fixture} (see "The fixture" in the README)`);
  }
  return fixture;
}

function checkIgnored({ root, env }) {
  const { status } = spawnSync("git", ["check-ignore", "-q", `${HOME_NAME}/config.json`], {
    cwd: root,
    env,
  });
  if (status !== 0) {
    throw new Error(`Git does not ignore ${HOME_NAME}/. Add "${HOME_NAME}/" to .gitignore first`);
  }
}

function suggestExcludes(root) {
  const configs = readdirSync(root).filter((name) =>
    /^(tsconfig\.json|eslint\.config\.[cm]?[jt]s)$/.test(name),
  );
  for (const name of configs) {
    if (!readFileSync(join(root, name), "utf8").includes(HOME_NAME)) {
      console.log(`Tip: ${name} doesn't mention ${HOME_NAME}. Exclude it so checks skip the fixture.`);
    }
  }
}

function refuseWhileRunning(daemon) {
  if (daemon.running()) {
    throw new Error("the dev daemon is running. Stop its service first, or run teardown");
  }
}

async function waitForPlugin(daemon, id) {
  const deadline = Date.now() + PLUGIN_START_TIMEOUT_MS;
  while (true) {
    const plugin = await daemon.plugin(id);
    if (plugin?.status === "running") return;
    if (plugin?.error || Date.now() > deadline) {
      throw new Error(`plugin ${id} did not start: ${JSON.stringify(plugin)}`);
    }
    await sleep(250, undefined, { signal: daemon.signal });
  }
}

async function buildHome(daemon, fixture) {
  const { root, home, env, signal } = daemon;
  console.log("Starting the dev daemon to set it up");
  await daemon.paseo(["daemon", "start"]);
  console.log("Installing the plugin from this worktree");
  await daemon.paseo(["plugin", "install", root]);
  await waitForPlugin(daemon, readJson(join(root, "paseo-plugin.json")).id);

  console.log("Running the fixture");
  const fixtureDir = join(home, "fixture");
  mkdirSync(fixtureDir);
  const { code } = await run(fixture, [], {
    cwd: root,
    env: { ...env, FIXTURE_DIR: fixtureDir },
    signal,
    group: true,
  });
  signal.throwIfAborted();
  if (code !== 0) throw new Error(`the fixture script failed (exit ${code})`);
}

async function rebuild(daemon) {
  const { root, home } = daemon;
  const fixture = findFixture(root);
  if (homeState(home) === "ready") refuseWhileRunning(daemon);
  // Left running by a setup that was killed.
  else await daemon.stop();
  wipeHome(home);
  writeConfig(home, await freePort());

  try {
    await buildHome(daemon, fixture);
  } catch (error) {
    await daemon.stop().catch((stopError) => {
      console.error(`paseo-plugin-dev: could not stop the dev daemon: ${stopError.message}`);
    });
    throw error;
  }
  await daemon.stop();
  markHome(home, { ready: true });
  suggestExcludes(root);
  console.log("Ready. Start the dev daemon's service from Paseo's Scripts menu.");
}

async function withLock(daemon, work) {
  const lock = lockHome(daemon.home);
  if (!lock) throw new Error("another setup or reset is running in this worktree. Wait for it");
  try {
    await work();
  } finally {
    lock.close();
  }
}

const commands = {
  async setup(daemon) {
    checkIgnored(daemon);
    await withLock(daemon, async () => {
      if (homeState(daemon.home) === "ready") {
        console.log("Already set up. Use reset to rebuild it.");
      } else {
        await rebuild(daemon);
      }
    });
    return 0;
  },

  async reset(daemon) {
    checkIgnored(daemon);
    await withLock(daemon, () => rebuild(daemon));
    return 0;
  },

  async run(daemon, env) {
    if (homeState(daemon.home) !== "ready") throw new Error("not set up yet. Run setup first");
    refuseWhileRunning(daemon);
    daemon.dropStalePidFile();
    const port = await checkPort(env.PASEO_PORT ?? savedPort(daemon.home));
    savePort(daemon.home, port);
    console.log(`Dev daemon: http://localhost:${port}`);
    const { code } = await run("paseo", ["daemon", "run", "--home", daemon.home], {
      cwd: daemon.root,
      env: daemon.env,
      signal: daemon.signal,
      relay: true,
    });
    return code;
  },

  async status(daemon) {
    if (isLocked(daemon.home)) {
      console.log("Setting up");
      return 0;
    }
    if (homeState(daemon.home) !== "ready") {
      console.log("Not set up");
      return 0;
    }
    const lock = daemon.running();
    const state = lock ? (lock.listen ? "running" : "starting") : "stopped";
    console.log(`Daemon: ${state}`);
    console.log(`Home:   ${daemon.home}`);
    if (state !== "running") return 0;
    const { id } = readJson(join(daemon.root, "paseo-plugin.json"));
    const plugin = await daemon.plugin(id);
    console.log(`URL:    http://localhost:${lock.listen.split(":").pop()}`);
    console.log(`Plugin: ${id} ${plugin?.status ?? "not installed"}`);
    if (plugin?.error) console.log(plugin.error);
    return 0;
  },

  async teardown(daemon) {
    console.log((await daemon.stop()) ? "Stopped the dev daemon" : "The dev daemon is not running");
    return 0;
  },
};

export async function main([name, ...rest], env = process.env) {
  if (name === "--help" || name === "-h") {
    console.log(USAGE);
    return 0;
  }
  if (!Object.hasOwn(commands, name ?? "") || rest.length > 0) {
    console.error(USAGE);
    return 2;
  }
  const interrupt = new AbortController();
  for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"]) {
    process.on(signal, () => interrupt.abort(new Error("interrupted")));
  }
  try {
    const root = findPluginRoot(process.cwd());
    const daemon = new DevDaemon({ home: devHome(root), root, env, signal: interrupt.signal });
    return await commands[name](daemon, env);
  } catch (error) {
    if (name !== "teardown") throw error;
    // A failed teardown would make Paseo keep the archived worktree on disk.
    console.error(`paseo-plugin-dev: teardown did not finish: ${error.message}`);
    return 0;
  }
}
