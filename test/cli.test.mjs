import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { devEnv } from "../src/paseo.mjs";

const BIN = fileURLToPath(new URL("../bin/paseo-plugin-dev.mjs", import.meta.url));
const FAKE_PASEO = fileURLToPath(new URL("fake-paseo.mjs", import.meta.url));

let root;
let fake;
let home;
let bystander;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "kit-cli-")));
  fake = realpathSync(mkdtempSync(join(tmpdir(), "kit-fake-")));
  home = join(root, ".paseo-dev");
  copyFileSync(FAKE_PASEO, join(fake, "paseo"));
  writeFileSync(join(root, "paseo-plugin.json"), '{"id":"sample"}');
  writeFileSync(join(root, ".gitignore"), ".paseo-dev/\n");
  execFileSync("git", ["init", "-q"], { cwd: root });
  writeFixture("exit 0");
});
afterEach(() => {
  bystander?.kill();
  bystander = undefined;
  if (supervisorAlive()) process.kill(supervisorPid());
});

function writeFixture(body) {
  mkdirSync(join(root, "dev"), { recursive: true });
  writeFileSync(join(root, "dev/fixture"), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
}

function start(command, { cwd = root, env = {} } = {}) {
  const child = spawn(process.execPath, [BIN, command], {
    cwd,
    detached: true,
    env: {
      ...process.env,
      FAKE: fake,
      PATH: `${fake}:${process.env.PATH}`,
      PASEO_HOME: "/main/home",
      PASEO_HOST: "127.0.0.1:6767",
      ...env,
    },
  });
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  const ended = new Promise((resolve) => {
    child.on("close", (code) => resolve({ code, output }));
  });
  return { child, ended };
}

function kit(command, options) {
  return start(command, options).ended;
}

async function appears(file) {
  while (!existsSync(file)) await sleep(10);
}

function supervisorPid() {
  return Number(readFileSync(join(fake, "supervisor"), "utf8"));
}

function isAlive(pid) {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

function supervisorAlive() {
  return existsSync(join(fake, "supervisor")) && isAlive(supervisorPid());
}

function startDaemonByHand() {
  execFileSync(join(fake, "paseo"), ["daemon", "start"], {
    env: { ...process.env, FAKE: fake, PASEO_HOME: home },
  });
}

function writeStalePidFile() {
  bystander = spawn("sleep", ["60"], { stdio: "ignore" });
  const startedAt = new Date(Date.now() - 3_600_000).toISOString();
  writeFileSync(join(home, "paseo.pid"), JSON.stringify({ pid: bystander.pid, startedAt }));
}

test("the child environment drops Paseo's and Git's inherited overrides", () => {
  const inherited = {
    PATH: "/bin",
    PASEO_HOME: "/main",
    PASEO_HOST: "x",
    GIT_DIR: "a",
    GIT_WORK_TREE: "b",
    GIT_INDEX_FILE: "c",
  };
  assert.deepEqual(devEnv(inherited, "/dev/home"), { PATH: "/bin", PASEO_HOME: "/dev/home" });
});

test("setup works on this worktree when GIT_DIR names another", async () => {
  const { code } = await kit("setup", { env: { GIT_DIR: "/nowhere" } });
  assert.equal(code, 0);
});

test("every CLI call from setup is aimed at the dev home", async () => {
  await kit("setup");
  const calls = readFileSync(join(fake, "calls"), "utf8").trim().split("\n");
  assert.deepEqual(calls.filter((call) => !call.startsWith(`${home}||--home ${home} `)), []);
});

test("the fixture gets the dev home, its folder and the plugin's root", async () => {
  writeFixture('echo "$PASEO_HOME|$FIXTURE_DIR|$PWD" > "$FAKE/fixture"');
  await kit("setup");
  const seen = readFileSync(join(fake, "fixture"), "utf8").trim();
  assert.equal(seen, `${home}|${home}/fixture|${root}`);
});

test("setup leaves the daemon stopped", async () => {
  await kit("setup");
  assert.equal(supervisorAlive(), false);
});

test("a failed fixture stops the daemon and fails setup", async () => {
  writeFixture("exit 3");
  const { code } = await kit("setup");
  assert.equal(code, 1);
  assert.equal(supervisorAlive(), false);
});

test("a failed stop does not hide why setup failed", async () => {
  writeFixture('touch "$FAKE/stop-fails"; exit 3');
  const { output } = await kit("setup");
  assert.match(output, /fixture script failed \(exit 3\)/);
});

test("pressing Ctrl-C twice still stops the daemon and the fixture's children", async () => {
  writeFixture('sleep 60 & echo $! > "$FAKE/child"; touch "$FAKE/started"; wait');
  const { child, ended } = start("setup");
  await appears(join(fake, "started"));
  process.kill(-child.pid, "SIGINT");
  await sleep(100);
  process.kill(-child.pid, "SIGINT");
  const { code } = await ended;
  assert.equal(code, 1);
  assert.equal(supervisorAlive(), false);
  assert.equal(isAlive(Number(readFileSync(join(fake, "child"), "utf8"))), false);
});

test("setup after a failed setup tries again", async () => {
  writeFixture("exit 3");
  await kit("setup");
  writeFixture("exit 0");
  assert.match((await kit("setup")).output, /Ready/);
});

test("setup recovers after an earlier one was killed", async () => {
  writeFixture('echo $$ > "$FAKE/fixture-pid"; touch "$FAKE/started"; exec sleep 60');
  const { child, ended } = start("setup");
  await appears(join(fake, "started"));
  child.kill("SIGKILL");
  const orphan = supervisorPid();
  process.kill(Number(readFileSync(join(fake, "fixture-pid"), "utf8")));
  await ended;
  writeFixture("exit 0");
  assert.match((await kit("setup")).output, /Ready/);
  assert.equal(isAlive(orphan), false);
});

test("a second setup waits its turn while the first one works", async () => {
  writeFixture('touch "$FAKE/started"; until [ -e "$FAKE/go" ]; do sleep 0.05; done');
  const { ended } = start("setup");
  await appears(join(fake, "started"));
  assert.match((await kit("status")).output, /Setting up/);
  assert.match((await kit("setup")).output, /another setup or reset is running/);
  writeFileSync(join(fake, "go"), "");
  assert.match((await ended).output, /Ready/);
});

test("setup of a finished home does nothing", async () => {
  await kit("setup");
  assert.match((await kit("setup")).output, /Already set up/);
});

test("setup refuses a home Git would commit", async () => {
  writeFileSync(join(root, ".gitignore"), "");
  assert.match((await kit("setup")).output, /\.gitignore/);
  assert.equal(existsSync(home), false);
});

test("reset refuses while the daemon runs", async () => {
  await kit("setup");
  startDaemonByHand();
  writeFileSync(join(home, "paseo.db"), "");
  assert.match((await kit("reset")).output, /Stop its service first/);
  assert.equal(existsSync(join(home, "paseo.db")), true);
});

test("reset recovers from a broken config and pid file", async () => {
  await kit("setup");
  writeFileSync(join(home, "config.json"), "{");
  writeFileSync(join(home, "paseo.pid"), "{");
  assert.match((await kit("reset")).output, /Ready/);
});

test("reset leaves alone a process that was given the dead daemon's pid", async () => {
  await kit("setup");
  writeStalePidFile();
  assert.match((await kit("reset")).output, /Ready/);
  assert.equal(isAlive(bystander.pid), true);
});

test("a closed terminal shuts the daemon down cleanly", async () => {
  await kit("setup");
  const { child, ended } = start("run");
  await appears(join(home, "paseo.pid"));
  process.kill(-child.pid, "SIGHUP");
  assert.equal((await ended).code, 0);
  assert.equal(supervisorAlive(), false);
  assert.equal(existsSync(join(home, "paseo.pid")), false);
});

test("run fails when a signal killed the daemon", async () => {
  await kit("setup");
  writeFileSync(join(fake, "die-by-signal"), "");
  const { ended } = start("run");
  await appears(join(home, "paseo.pid"));
  process.kill(supervisorPid());
  assert.equal((await ended).code, 137);
});

test("teardown stops a daemon that is still running", async () => {
  await kit("setup");
  startDaemonByHand();
  assert.match((await kit("teardown")).output, /Stopped/);
  assert.equal(supervisorAlive(), false);
});

test("teardown leaves alone a process that was given the dead daemon's pid", async () => {
  await kit("setup");
  writeStalePidFile();
  assert.match((await kit("teardown")).output, /not running/);
  assert.equal(isAlive(bystander.pid), true);
});

test("teardown in a copied worktree leaves the original's daemon alone", async () => {
  await kit("setup");
  startDaemonByHand();
  const copy = `${root}-copy`;
  cpSync(root, copy, { recursive: true });
  assert.match((await kit("teardown", { cwd: copy })).output, /not running/);
  assert.equal(supervisorAlive(), true);
});

test("teardown only warns when the daemon won't stop", async () => {
  await kit("setup");
  startDaemonByHand();
  writeFileSync(join(fake, "stop-fails"), "");
  const { code, output } = await kit("teardown");
  assert.equal(code, 0);
  assert.match(output, /teardown did not finish/);
});

test("teardown only warns about a symlinked home, and leaves its daemon alone", async () => {
  await kit("setup");
  startDaemonByHand();
  renameSync(home, `${root}-moved`);
  symlinkSync(`${root}-moved`, home);
  const { code, output } = await kit("teardown");
  assert.equal(code, 0);
  assert.match(output, /symlink/);
  assert.equal(supervisorAlive(), true);
});

test("teardown only warns outside a plugin", async () => {
  assert.equal((await kit("teardown", { cwd: fake })).code, 0);
});
