import { spawn, spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { constants } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { homeState } from "./home.mjs";

const GIT_OVERRIDES = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"];
const STOP_LIMIT_MS = 40_000;

export function devEnv(env, home) {
  const clean = Object.fromEntries(
    Object.entries(env).filter(
      ([name]) => !name.startsWith("PASEO_") && !GIT_OVERRIDES.includes(name),
    ),
  );
  // Paseo's hooks name their own CLI; use it when PATH has none.
  if (env.PASEO_CLI) clean.PATH = `${env.PATH}${delimiter}${dirname(env.PASEO_CLI)}`;
  clean.PASEO_HOME = home;
  return clean;
}

// Every child gets its own process group, so Ctrl-C or a closed terminal reaches only the kit,
// which then stops the child once and in order.
export function run(
  command,
  args,
  { signal, capture = false, relay = false, group = false, ...options },
) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      ...options,
      detached: true,
      stdio: ["ignore", capture || relay ? "pipe" : "inherit", relay ? "pipe" : "inherit"],
    });
    let output = "";
    if (capture) child.stdout.on("data", (chunk) => (output += chunk));
    if (relay) {
      // Paseo's supervisor crashes mid-shutdown if it writes to a terminal that has closed.
      for (const name of ["stdout", "stderr"]) {
        process[name].on("error", () => {});
        child[name].on("data", (chunk) => process[name].write(chunk));
      }
    }

    const stop = () => {
      try {
        process.kill(group ? -child.pid : child.pid, "SIGTERM");
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    };
    signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) stop();

    child.on("error", (error) => {
      signal?.removeEventListener("abort", stop);
      reject(new Error(`could not run ${command}: ${error.message}`));
    });
    child.on("exit", () => signal?.removeEventListener("abort", stop));
    child.on("close", (code, killedBy) => {
      resolve({ code: code ?? 128 + constants.signals[killedBy], output });
    });
  });
}

// The supervisor had this pid when it wrote startedAt. A process that has it now and started no
// later is that supervisor; one that started later was given the number after it died.
function isWriter({ pid, startedAt }) {
  try {
    process.kill(pid, 0);
  } catch (error) {
    if (error.code === "ESRCH") return false;
  }
  const ps = spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, LC_ALL: "C", TZ: "UTC" },
  });
  if (ps.status === 1 && !ps.stdout.trim() && !ps.stderr.trim()) return false;
  const started = Date.parse(`${ps.stdout?.trim()} UTC`);
  const recorded = Date.parse(startedAt);
  if (Number.isNaN(started) || Number.isNaN(recorded)) {
    throw new Error(`can't tell whether process ${pid} is the dev daemon, so leaving it alone`);
  }
  return started <= recorded + 1000;
}

export class DevDaemon {
  constructor({ home, root, env, signal }) {
    this.home = home;
    this.root = root;
    this.env = devEnv(env, home);
    this.signal = signal;
    this.pidFile = join(home, "paseo.pid");
  }

  async paseo(args, { signal = this.signal, ...options } = {}) {
    signal?.throwIfAborted();
    const { code, output } = await run("paseo", ["--home", this.home, ...args], {
      cwd: this.root,
      env: this.env,
      signal,
      capture: true,
      ...options,
    });
    signal?.throwIfAborted();
    if (code !== 0) throw new Error(`\`paseo ${args.join(" ")}\` failed: ${output.trim()}`);
    return output;
  }

  // Paseo itself trusts the pid file whenever any process has that pid, and would signal it.
  running() {
    if (homeState(this.home) === "none") return null;
    let lock;
    try {
      lock = JSON.parse(readFileSync(this.pidFile, "utf8"));
    } catch {
      return null;
    }
    return Number.isInteger(lock?.pid) && lock.pid > 1 && isWriter(lock) ? lock : null;
  }

  dropStalePidFile() {
    rmSync(this.pidFile, { force: true });
  }

  async plugin(id) {
    const plugins = JSON.parse(await this.paseo(["plugin", "ls", "--json"]));
    return plugins.find((plugin) => plugin.id === id);
  }

  async stop() {
    if (!this.running()) return false;
    // Not interruptible: this is how an interrupted setup cleans up after itself.
    await this.paseo(["daemon", "stop", "--force", "--json"], {
      signal: null,
      timeout: STOP_LIMIT_MS,
    });
    return true;
  }
}
