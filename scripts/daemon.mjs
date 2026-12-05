import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { loadConfig } from "../src/config.mjs";

const action = (process.argv[2] || "status").toLowerCase();
const config = loadConfig({ requireCredentials: false });
const pidFile = path.join(config.dataDir, "bot.pid");
const logFile = path.join(config.dataDir, "bot.log");

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readRunningPid() {
  if (!fs.existsSync(pidFile)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(pidFile, "utf8"));
    const pid = Number(raw?.pid);
    return isPidAlive(pid) ? pid : null;
  } catch {
    return null;
  }
}

function writePid(pid) {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(pidFile, JSON.stringify({ pid, startedAt: new Date().toISOString() }, null, 2), "utf8");
}

function removePid() {
  try {
    if (fs.existsSync(pidFile)) fs.unlinkSync(pidFile);
  } catch {}
}

function isConfigured() {
  return Boolean(config.token && config.allowedUserIds.size > 0);
}

function startDaemon() {
  if (!isConfigured()) {
    console.log(JSON.stringify({ ok: false, running: false, configured: false, error: "Falta configurar .env (ejecuta npm run setup)." }));
    process.exitCode = 1;
    return;
  }
  const existing = readRunningPid();
  if (existing) {
    console.log(JSON.stringify({ ok: true, running: true, configured: true, pid: existing, alreadyRunning: true }));
    return;
  }

  fs.mkdirSync(config.dataDir, { recursive: true });
  const outFd = fs.openSync(logFile, "a");
  const child = spawn(process.execPath, [path.join(config.rootDir, "src", "index.mjs")], {
    cwd: config.rootDir,
    detached: true,
    windowsHide: true,
    stdio: ["ignore", outFd, outFd],
  });
  child.unref();
  fs.closeSync(outFd);
  writePid(child.pid);
  console.log(JSON.stringify({ ok: true, running: true, configured: true, pid: child.pid, logFile }));
}

function ensureDaemon() {
  if (!isConfigured()) {
    console.log(JSON.stringify({ ok: true, running: false, configured: false }));
    return;
  }
  const existing = readRunningPid();
  if (existing) {
    console.log(JSON.stringify({ ok: true, running: true, configured: true, pid: existing }));
    return;
  }
  startDaemon();
}

function stopDaemon() {
  const pid = readRunningPid();
  if (!pid) {
    removePid();
    console.log(JSON.stringify({ ok: true, running: false, stopped: false }));
    return;
  }
  try {
    process.kill(pid, "SIGTERM");
  } catch {}
  removePid();
  console.log(JSON.stringify({ ok: true, running: false, stopped: true, pid }));
}

function statusDaemon() {
  const pid = readRunningPid();
  if (!pid) removePid();
  console.log(JSON.stringify({
    ok: true,
    configured: isConfigured(),
    running: Boolean(pid),
    pid: pid || null,
    logFile,
  }));
}

switch (action) {
  case "start":
    startDaemon();
    break;
  case "ensure":
    ensureDaemon();
    break;
  case "stop":
    stopDaemon();
    break;
  case "status":
    statusDaemon();
    break;
  default:
    console.error(`Acción desconocida: ${action}. Usa start | stop | status | ensure.`);
    process.exit(1);
}
