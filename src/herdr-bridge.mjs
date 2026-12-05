import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parseAntigravityUsage } from "./antigravity-usage.mjs";
import { redactSecrets } from "./redactor.mjs";
import { extractLatestAgentReply } from "./reply-extractor.mjs";

const VALID_TERMINAL_RE = /^[A-Za-z0-9][A-Za-z0-9_./:@-]{0,127}$/;
const VALID_TASK_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,95}$/;

export function normalizeSingleLineMessage(text) {
  return String(text ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(" | ");
}

export function isDismissibleCodexOverlay(screenText) {
  const tail = String(screenText ?? "")
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0)
    .slice(-8)
    .join("\n");
  if (!tail || /\besc\s+to\s+interrupt\b/i.test(tail)) return false;
  if (/tab\/1[\u2013-]6\s+report/i.test(tail) && /\besc\s+back\b/i.test(tail)) return true;
  if (/←\/→.*esc\s+back/i.test(tail)) return true;
  if (/update\s+available/i.test(tail) && /\besc\s+to\s+(?:close|dismiss)\b/i.test(tail)) return true;
  return /\besc\s+(?:back|to\s+close|to\s+dismiss)\b/i.test(tail);
}

const PURE_SHELLS = new Set([
  "powershell",
  "powershell.exe",
  "pwsh",
  "pwsh.exe",
  "cmd",
  "cmd.exe",
  "bash",
  "bash.exe",
  "zsh",
  "sh",
  "fish",
]);

function normalizeAgentName(raw, hasStatus = false) {
  const s = String(raw ?? "").trim().toLowerCase();
  if (!s) return null;
  const base = s.replace(/\.exe$/i, "");
  if (base === "antigravity" || base === "agy") return "antigravity";
  if (base === "codex") return "codex";
  if (base === "claude" || base === "claude-code" || base === "claude code") return "claude";
  if (base === "opencode" || base === "pi" || base === "gemini") return base;
  if (hasStatus && !PURE_SHELLS.has(s) && !PURE_SHELLS.has(base)) return base;
  return null;
}

function validateTerminal(terminal) {
  const t = String(terminal ?? "").trim();
  if (!t || t.startsWith("-") || !VALID_TERMINAL_RE.test(t)) {
    throw new Error(`Terminal inválido: '${terminal}'.`);
  }
  return t;
}

function buildCleanEnv() {
  const env = { ...process.env };
  delete env.HC_TERMINAL_ID;
  delete env.HC_SCOPE;
  return env;
}

function defaultExecFn(bin, args, { timeoutMs = 15000, env = buildCleanEnv() } = {}) {
  return new Promise((resolve) => {
    execFile(
      bin,
      args,
      {
        encoding: "utf8",
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
        env,
      },
      (err, stdout, stderr) => {
        const out = String(stdout ?? "").trim();
        let data = null;
        if (out.startsWith("{") || out.startsWith("[")) {
          try {
            data = JSON.parse(out);
          } catch {}
        }
        if (err) {
          resolve({
            ok: false,
            code: typeof err.code === "number" ? err.code : 1,
            stdout: out,
            stderr: String(stderr ?? err.message ?? ""),
            data,
          });
          return;
        }
        resolve({ ok: true, code: 0, stdout: out, stderr: String(stderr ?? ""), data });
      },
    );
  });
}

function readJsonSafe(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function findRolloutFiles(rootDir) {
  if (!rootDir || !fs.existsSync(rootDir)) return [];
  const results = [];
  const stack = [rootDir];
  while (stack.length > 0) {
    const dir = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        stack.push(full);
      } else if (ent.isFile() && ent.name.startsWith("rollout-") && ent.name.endsWith(".jsonl")) {
        try {
          const stat = fs.statSync(full);
          results.push({ path: full, mtimeMs: stat.mtimeMs });
        } catch {}
      }
    }
  }
  results.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return results.map((r) => r.path);
}

function extractQuotaFromRollout(filePath) {
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  let fallback = null;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    const limits = obj?.payload?.rate_limits ?? obj?.rate_limits;
    if (!limits?.primary && !limits?.secondary) continue;
    const record = { limits, timestamp: obj.timestamp };
    if (limits.limit_id === "codex") return record;
    if (!fallback) fallback = record;
  }
  return fallback;
}

function codexWindow(window, now) {
  if (!Number.isFinite(window?.used_percent)) return null;
  const reset = new Date(Number(window.resets_at) * 1000);
  const resetsAt = window.resets_at && Number.isFinite(reset.getTime()) ? reset.toISOString() : null;
  const expired = resetsAt !== null && reset.getTime() <= now;
  return {
    remainingPct: expired ? null : Math.max(0, Math.min(100, Math.round(100 - window.used_percent))),
    resetsAt,
    expired,
  };
}

function readCodexUsage(sessionsDir, now) {
  let latest = null;
  let latestTimestamp = -Infinity;
  for (const file of findRolloutFiles(sessionsDir).slice(0, 12)) {
    try {
      const record = extractQuotaFromRollout(file);
      if (!record) continue;
      const timestamp = Date.parse(record.timestamp ?? "") || fs.statSync(file).mtimeMs;
      const primary = codexWindow(record.limits.primary, now);
      const secondary = codexWindow(record.limits.secondary, now);
      if ((primary || secondary) && timestamp > latestTimestamp) {
        latest = { planType: record.limits.plan_type ?? null, primary, secondary };
        latestTimestamp = timestamp;
      }
    } catch {
      // A session can be rotated or removed while it is being read.
    }
  }
  return latest;
}

export function createHerdrBridge({
  hcBin = "hc",
  herdrAppBin = "herdr-app",
  codexSessionsDir = path.join(os.homedir(), ".codex", "sessions"),
  coordinatorCliPath = null,
  coordinatorStatePath = null,
  sessionMemoryPath = null,
  execFn = defaultExecFn,
  confirmDelayMs = 450,
} = {}) {
  async function hc(args, timeoutMs = 15000) {
    return execFn(hcBin, args, { timeoutMs, env: buildCleanEnv() });
  }

  return {
    async listSpacesAndAgents() {
      const lsRes = await hc(["ls", "--json"]);
      if (!lsRes.ok || !Array.isArray(lsRes.data?.terminals)) {
        return { ok: false, spaces: [], error: lsRes.stderr || lsRes.stdout || "No se pudo consultar hc ls" };
      }

      const appLsRes = await execFn(herdrAppBin, ["ls"], { timeoutMs: 8000, env: buildCleanEnv() }).catch(() => ({ ok: false }));
      const appSpaces = Array.isArray(appLsRes?.data?.spaces) ? appLsRes.data.spaces : [];
      const sessionMem = readJsonSafe(sessionMemoryPath);

      const paneTermSpace = new Map();
      for (const [spId, sp] of Object.entries(sessionMem?.spaces ?? {})) {
        for (const pane of Object.values(sp?.panes ?? {})) {
          if (pane?.terminal) paneTermSpace.set(pane.terminal, spId);
        }
      }

      const spaceMap = new Map();
      for (const sp of appSpaces) {
        const memSp = sessionMem?.spaces?.[sp.id];
        spaceMap.set(sp.id, {
          id: sp.id,
          name: sp.name || memSp?.name || sp.id,
          folder: memSp?.folder || sp.folder || "",
          active: Boolean(sp.active),
          agents: [],
        });
      }

      for (const term of lsRes.data.terminals) {
        if (term.state !== "live") continue;
        const agent = normalizeAgentName(term.agent || term.status?.app, Boolean(term.status));
        if (!agent) continue;

        let spId = term.labels?.["herdr.space"] || null;
        if (!spId) {
          const getRes = await hc(["get", term.address, "--json"]);
          spId = getRes.ok ? getRes.terminal?.labels?.["herdr.space"] || getRes.data?.labels?.["herdr.space"] : null;
        }
        if (!spId) spId = paneTermSpace.get(term.address) || "unknown";

        if (!spaceMap.has(spId)) {
          const memSp = sessionMem?.spaces?.[spId];
          const whereName = String(term.where ?? "").split("/")[0]?.trim();
          spaceMap.set(spId, {
            id: spId,
            name: memSp?.name || whereName || spId,
            folder: memSp?.folder || term.cwd || "",
            active: false,
            agents: [],
          });
        }

        const status = typeof term.status === "string" ? term.status : (term.status?.state || "idle");
        spaceMap.get(spId).agents.push({
          address: term.address,
          agent,
          status,
          turn: typeof term.turn === "number" ? term.turn : 0,
          cwd: term.cwd || "",
          where: term.where || "",
          title: term.title || "",
          spaceId: spId,
        });
      }

      const spaces = [...spaceMap.values()].filter((s) => s.agents.length > 0);
      return { ok: true, spaces, error: null };
    },

    async readTerminal(terminal, lines = 80) {
      const t = validateTerminal(terminal);
      const n = Math.max(5, Math.min(300, Number(lines) || 80));
      const res = await hc(["read", t, "--lines", String(n), "--json"]);
      if (!res.ok || typeof res.data?.text !== "string") {
        return { ok: false, text: "", error: res.stderr || res.stdout || "No se pudo leer la terminal." };
      }
      return { ok: true, text: redactSecrets(res.data.text), error: null };
    },

    async sendPromptToAgent(terminal, text, { wait = true, timeoutSec = 240, readLines = 180 } = {}) {
      const t = validateTerminal(terminal);
      const payload = normalizeSingleLineMessage(text);
      if (!payload) return { ok: false, error: "El mensaje está vacío." };

      const preGet = await hc(["get", t, "--json"]);
      const liveState = preGet.ok ? preGet.data?.status?.state : null;
      const agent = normalizeAgentName(preGet.ok ? preGet.data?.status?.app : null);
      if (liveState === "working") {
        return {
          ok: false,
          skippedBusy: true,
          reason: "agent_busy",
          error: `El agente en ${t} está ocupado ahora mismo.`,
        };
      }

      if (agent === "codex" && (liveState === "idle" || liveState === "done")) {
        const screenRes = await hc(["read", t, "--lines", "15", "--json"]);
        if (screenRes.ok && isDismissibleCodexOverlay(screenRes.data?.text)) {
          await hc(["keys", t, "esc"]);
          const escWait = Math.min(confirmDelayMs, 300);
          if (escWait > 0) await new Promise((r) => setTimeout(r, escWait));
        }
      }

      let sendRes = await hc(["send", t, payload, "--if", "idle", "--json"]);
      const combined = `${sendRes.stdout}\n${sendRes.stderr}`.toLowerCase();
      const rejectedByIf = !sendRes.ok && (combined.includes("not idle") || combined.includes("done") || combined.includes("--if") || combined.includes("status"));
      if (rejectedByIf && (liveState === "done" || liveState === "idle")) {
        sendRes = await hc(["send", t, payload, "--json"]);
      }

      if (!sendRes.ok) {
        return { ok: false, error: sendRes.stderr || sendRes.stdout || "No se pudo enviar el mensaje." };
      }

      const sentTurn = typeof sendRes.data?.turn === "number" ? sendRes.data.turn : null;
      if (confirmDelayMs > 0) await new Promise((r) => setTimeout(r, confirmDelayMs));
      const postGet = await hc(["get", t, "--json"]);
      const postState = postGet.ok ? postGet.data?.status?.state : null;
      const postTurn = typeof postGet.data?.turn === "number" ? postGet.data.turn : null;
      if ((postState === "idle" || postState === "done") && (sentTurn === null || postTurn === null || postTurn === sentTurn)) {
        await hc(["keys", t, "enter"]);
      }

      if (!wait) {
        return { ok: true, waited: false, sendData: sendRes.data };
      }

      const safeTimeout = Math.max(10, Number(timeoutSec) || 240);
      const waitRes = await hc(["wait", t, "--timeout", String(safeTimeout), "--json"], (safeTimeout + 15) * 1000);
      const postWaitGet = await hc(["get", t, "--json"]);
      const finalTurn = postWaitGet.ok && typeof postWaitGet.data?.turn === "number"
        ? postWaitGet.data.turn
        : (typeof waitRes.data?.turn === "number" ? waitRes.data.turn : null);
      const finalStatus = postWaitGet.ok
        ? (postWaitGet.data?.status?.state ?? null)
        : (waitRes.data?.status ?? null);
      const readRes = await this.readTerminal(t, readLines);
      const rawTail = readRes.ok ? readRes.text : "";
      const reply = rawTail ? extractLatestAgentReply(rawTail, { agent }) : "";
      return {
        ok: true,
        waited: true,
        waitOk: waitRes.ok,
        tail: rawTail,
        reply,
        finalTurn,
        finalStatus,
        agent,
        sendData: sendRes.data,
        error: null,
      };
    },

    async interruptAgent(terminal) {
      const t = validateTerminal(terminal);
      const res = await hc(["keys", t, "ctrl+c"]);
      return { ok: res.ok, error: res.ok ? null : (res.stderr || res.stdout || "No se pudo interrumpir.") };
    },

    async captureHerdrScreenshot(outputPath) {
      fs.mkdirSync(path.dirname(outputPath), { recursive: true });
      const res = await execFn(herdrAppBin, ["shot", outputPath], { timeoutMs: 12000, env: buildCleanEnv() });
      const exists = fs.existsSync(outputPath);
      return {
        ok: res.ok && exists,
        path: outputPath,
        error: res.ok && exists ? null : (res.stderr || res.stdout || "No se pudo capturar la ventana de Herdr."),
      };
    },

    async getUsageSummary() {
      const now = Date.now();
      const codex = readCodexUsage(codexSessionsDir, now);
      let agyGroups = null;
      try {
        const result = await execFn("agy", ["usage", "--json"], { timeoutMs: 15000, env: buildCleanEnv() });
        if (result.ok) agyGroups = parseAntigravityUsage(result.stdout);
      } catch {
        // Codex usage remains available if Antigravity cannot be queried.
      }

      const manual = readJsonSafe(coordinatorStatePath)?.quota?.manual?.antigravity;
      const updatedAt = Date.parse(manual?.updatedAt);
      const resetsAt = Date.parse(manual?.resetsAt);
      const manualWindow = (value) => Number.isFinite(value)
        ? { remainingPct: Math.max(0, Math.min(100, Math.round(value))), resetsAt: manual.resetsAt ?? null }
        : null;
      const antigravity = !agyGroups && manual && !(now - updatedAt > 86400000) && !(resetsAt <= now)
        ? { source: "manual", primary: manualWindow(manual.primaryRemainingPct), secondary: manualWindow(manual.weeklyRemainingPct) }
        : null;
      return { codex, agyGroups, antigravity };
    },

    async getCoordinatorInfo() {
      const st = readJsonSafe(coordinatorStatePath);
      const tasks = Array.isArray(st?.tasks) ? st.tasks : [];
      return {
        available: Boolean(coordinatorCliPath),
        autoTick: st ? st.autoTick !== false : true,
        awaitingApproval: tasks
          .filter((t) => t.status === "awaiting_approval")
          .map((t) => ({
            id: t.id,
            title: t.title,
            blockedReason: t.blockedReason || "Acción sensible pendiente",
            spaceId: t.spaceId,
          })),
        tasksCount: tasks.filter((t) => !["done", "cancelled", "failed"].includes(t.status)).length,
      };
    },

    async decideApproval(taskId, action) {
      if (!coordinatorCliPath) return { ok: false, error: "Coordinador local no instalado." };
      if (!["approve", "reject"].includes(action)) return { ok: false, error: "Acción inválida." };
      if (!VALID_TASK_ID_RE.test(String(taskId ?? ""))) return { ok: false, error: "ID de tarea inválido." };
      const res = await execFn("node", [coordinatorCliPath, action, "--task", taskId], {
        timeoutMs: 12000,
        env: buildCleanEnv(),
      });
      return { ok: res.ok && res.data?.ok !== false, error: res.stderr || res.stdout || null };
    },

    async toggleAutoTick() {
      if (!coordinatorCliPath) return { ok: false, error: "Coordinador local no instalado." };
      const info = await this.getCoordinatorInfo();
      const nextVal = !info.autoTick;
      const res = await execFn("node", [coordinatorCliPath, "set-auto-tick", "--value", String(nextVal)], {
        timeoutMs: 12000,
        env: buildCleanEnv(),
      });
      return { ok: res.ok, autoTick: nextVal, error: res.stderr || res.stdout || null };
    },
  };
}
