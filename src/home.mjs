import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const HOME_NAME = ".paseo-dev";
export const MAIN_PORT = 6767;
const MARKER = "kit.json";
const LOCK = "kit.lock";
const SQLITE_BUSY = 5;
const IDENTITY = ["server-id", "daemon-keypair.json"];

export function findPluginRoot(start) {
  let folder = realpathSync(start);
  while (!existsSync(join(folder, "paseo-plugin.json"))) {
    if (existsSync(join(folder, ".git")) || folder === dirname(folder)) {
      throw new Error(`no paseo-plugin.json between ${start} and the top of its Git worktree`);
    }
    folder = dirname(folder);
  }
  return folder;
}

export function devHome(root, mainHome = join(homedir(), ".paseo")) {
  const home = join(realpathSync(root), HOME_NAME);
  const stats = lstatSync(home, { throwIfNoEntry: false });
  if (stats?.isSymbolicLink()) {
    throw new Error(`${home} is a symlink; refusing to use a home outside this worktree`);
  }
  if (stats && !stats.isDirectory()) throw new Error(`${home} is not a folder`);
  if (stats && existsSync(mainHome) && realpathSync(home) === realpathSync(mainHome)) {
    throw new Error(`${home} is the main Paseo home; refusing to use it`);
  }
  return home;
}

function writeJson(file, value) {
  const draft = `${file}.${process.pid}.tmp`;
  writeFileSync(draft, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(draft, file);
}

// "none": the kit has made nothing here, or it came along in a copy of another worktree.
export function homeState(home) {
  let marker;
  try {
    marker = JSON.parse(readFileSync(join(home, MARKER), "utf8"));
  } catch {
    return "none";
  }
  if (marker?.root !== dirname(home)) return "none";
  return marker.ready ? "ready" : "unfinished";
}

export function markHome(home, { ready }) {
  writeJson(join(home, MARKER), { root: dirname(home), ready });
}

export function wipeHome(home) {
  const own = homeState(home) !== "none";
  if (own) markHome(home, { ready: false });
  const kept = own ? [LOCK, MARKER, ...IDENTITY] : [LOCK];
  for (const name of readdirSync(home)) {
    if (!kept.includes(name)) rmSync(join(home, name), { recursive: true, force: true });
  }
  // Only once a copy's pid file is gone: it names the original worktree's daemon.
  if (!own) markHome(home, { ready: false });
}

// The system drops an SQLite lock when its process dies, so a killed setup leaves none behind.
export function lockHome(home) {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const lock = new DatabaseSync(join(home, LOCK));
  try {
    lock.exec("PRAGMA busy_timeout = 1000; BEGIN EXCLUSIVE");
  } catch (error) {
    lock.close();
    if (error.errcode !== SQLITE_BUSY) throw error;
    return null;
  }
  return lock;
}

export function isLocked(home) {
  if (!existsSync(join(home, LOCK))) return false;
  const lock = lockHome(home);
  lock?.close();
  return lock === null;
}

export function writeConfig(home, port) {
  writeJson(join(home, "config.json"), {
    version: 1,
    daemon: { listen: `127.0.0.1:${port}`, relay: { enabled: false } },
    pluginsEnabled: true,
    features: {
      webUi: { enabled: true },
      dictation: { enabled: false },
      voiceMode: { enabled: false },
    },
  });
}

function readConfig(home) {
  try {
    return JSON.parse(readFileSync(join(home, "config.json"), "utf8"));
  } catch (error) {
    throw new Error(`can't read the dev daemon's config.json. Run reset (${error.message})`);
  }
}

export function savedPort(home) {
  return Number(readConfig(home).daemon?.listen?.split(":").pop());
}

export function savePort(home, port) {
  const config = readConfig(home);
  config.daemon = { ...config.daemon, listen: `127.0.0.1:${port}` };
  writeJson(join(home, "config.json"), config);
}

function listen(port) {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const { port: chosen } = server.address();
      server.close(() => resolve(chosen));
    });
  });
}

export function freePort() {
  return listen(0);
}

export async function checkPort(value) {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`"${value}" is not a port`);
  }
  if (port === MAIN_PORT) throw new Error(`port ${MAIN_PORT} belongs to the main Paseo daemon`);
  try {
    await listen(port);
  } catch (error) {
    throw new Error(`port ${port} is not free (${error.code})`);
  }
  return port;
}
