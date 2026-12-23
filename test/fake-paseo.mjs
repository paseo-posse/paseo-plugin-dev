#!/usr/bin/env node
// Stands in for the paseo CLI. Like the real one, `daemon stop` trusts the pid file and signals
// whatever process has that pid. Its supervisor is a real process.
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const home = process.env.PASEO_HOME;
const pidFile = join(home, "paseo.pid");
const call = process.argv.slice(2).join(" ");
appendFileSync(join(process.env.FAKE, "calls"), `${home}|${process.env.PASEO_HOST ?? ""}|${call}\n`);

function supervisor() {
  const child = spawn("sleep", ["60"], { detached: true, stdio: "ignore" });
  writeFileSync(
    pidFile,
    JSON.stringify({ pid: child.pid, startedAt: new Date().toISOString(), listen: "127.0.0.1:1" }),
  );
  writeFileSync(join(process.env.FAKE, "supervisor"), String(child.pid));
  return child;
}

if (call.includes("daemon start")) supervisor().unref();
if (call.includes("daemon run")) {
  const child = supervisor();
  process.on("SIGTERM", () => child.kill());
  child.on("exit", () => {
    rmSync(pidFile);
    if (existsSync(join(process.env.FAKE, "die-by-signal"))) process.kill(process.pid, "SIGKILL");
  });
}
if (call.includes("daemon stop")) {
  if (existsSync(join(process.env.FAKE, "stop-fails"))) process.exit(1);
  await sleep(300);
  process.kill(JSON.parse(readFileSync(pidFile, "utf8")).pid, "SIGTERM");
  rmSync(pidFile);
}
if (call.includes("plugin ls")) console.log('[{"id":"sample","status":"running"}]');
