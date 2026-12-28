import assert from "node:assert/strict";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import {
  checkPort,
  devHome,
  findPluginRoot,
  homeState,
  markHome,
  savePort,
  savedPort,
  wipeHome,
  writeConfig,
} from "../src/home.mjs";

let root;
let home;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "kit-home-")));
  home = join(root, ".paseo-dev");
  mkdirSync(home);
});

test("a symlinked dev home is refused", () => {
  const linked = join(root, "linked");
  mkdirSync(linked);
  symlinkSync(home, join(linked, ".paseo-dev"));
  assert.throws(() => devHome(linked), /symlink/);
});

test("a main home that points at the dev home is refused", () => {
  symlinkSync(home, join(root, "main"));
  assert.throws(() => devHome(root, join(root, "main")), /main Paseo home/);
});

test("the plugin is not looked for above the Git worktree", () => {
  const inner = join(root, "inner");
  mkdirSync(join(inner, ".git"), { recursive: true });
  writeFileSync(join(root, "paseo-plugin.json"), "{}");
  assert.throws(() => findPluginRoot(inner), /no paseo-plugin.json/);
});

test("the main daemon's port is refused", async () => {
  await assert.rejects(checkPort("6767"), /main Paseo daemon/);
});

test("a new port replaces the saved one", () => {
  writeConfig(home, 51000);
  savePort(home, 52000);
  assert.equal(savedPort(home), 52000);
});

test("a wipe keeps only the daemon's identity and the kit's own files", () => {
  markHome(home, { ready: true });
  writeFileSync(join(home, "server-id"), "srv_1");
  writeFileSync(join(home, "daemon-keypair.json"), "{}");
  writeFileSync(join(home, "kit.lock"), "");
  for (const name of ["paseo.db", "paseo.db-wal", "paseo.db-shm"]) {
    writeFileSync(join(home, name), "");
  }
  mkdirSync(join(home, "plugin-data", "my-plugin"), { recursive: true });
  writeFileSync(join(home, "plugin-data", "my-plugin", "state.db"), "");
  mkdirSync(join(home, "fixture"));
  wipeHome(home);
  assert.deepEqual(readdirSync(home).sort(), [
    "daemon-keypair.json",
    "kit.json",
    "kit.lock",
    "server-id",
  ]);
});

test("a home whose wipe failed is not ready", () => {
  markHome(home, { ready: true });
  const stuck = join(home, "a-stuck-folder");
  mkdirSync(stuck);
  writeFileSync(join(stuck, "file"), "");
  chmodSync(stuck, 0o500);
  assert.throws(() => wipeHome(home));
  chmodSync(stuck, 0o700);
  assert.equal(homeState(home), "unfinished");
});

test("a wipe does not follow links out of the dev home", () => {
  const outside = join(root, "outside");
  mkdirSync(outside);
  writeFileSync(join(outside, "precious"), "");
  symlinkSync(outside, join(home, "link"));
  wipeHome(home);
  assert.deepEqual(readdirSync(outside), ["precious"]);
});

test("a copied worktree does not count as set up, and gives up the original's identity", () => {
  markHome(home, { ready: true });
  writeFileSync(join(home, "server-id"), "srv_1");
  const copy = join(root, "copy", ".paseo-dev");
  cpSync(home, copy, { recursive: true });
  assert.equal(homeState(copy), "none");
  wipeHome(copy);
  assert.equal(existsSync(join(copy, "server-id")), false);
});
