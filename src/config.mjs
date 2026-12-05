import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, "..");

export function parseDotEnv(raw) {
  const env = {};
  for (const line of String(raw ?? "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    env[key] = val;
  }
  return env;
}

export function formatDotEnv(entries) {
  return Object.entries(entries)
    .map(([k, v]) => `${k}=${String(v ?? "").replace(/[\r\n]/g, "")}`)
    .join("\n") + "\n";
}

function parseBool(val, fallback) {
  if (val === undefined || val === null || val === "") return fallback;
  const norm = String(val).trim().toLowerCase();
  if (["1", "true", "yes", "on", "si", "sí"].includes(norm)) return true;
  if (["0", "false", "no", "off"].includes(norm)) return false;
  return fallback;
}

function resolveDefaultHerdrAppBin() {
  if (process.platform === "win32") {
    const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    const candidate = path.join(localApp, "Programs", "herdr-app", "herdr-app.exe");
    if (fs.existsSync(candidate)) return candidate;
  }
  return "herdr-app";
}

function resolveDefaultPythonBin(rootDir) {
  const winVenv = path.join(rootDir, ".venv", "Scripts", "python.exe");
  if (fs.existsSync(winVenv)) return winVenv;
  const nixVenv = path.join(rootDir, ".venv", "bin", "python");
  if (fs.existsSync(nixVenv)) return nixVenv;
  return process.platform === "win32" ? "python" : "python3";
}

export function loadConfig({ rootDir = REPO_ROOT, requireCredentials = true } = {}) {
  const envPath = path.join(rootDir, ".env");
  const fileEnv = fs.existsSync(envPath) ? parseDotEnv(fs.readFileSync(envPath, "utf8")) : {};
  const merged = { ...fileEnv, ...process.env };

  const token = String(merged.TELEGRAM_BOT_TOKEN || "").trim();
  const allowedUserIds = new Set(
    String(merged.TELEGRAM_ALLOWED_USER_ID || "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => /^\d+$/.test(s))
      .map((s) => Number(s)),
  );

  if (requireCredentials) {
    if (!token) {
      throw new Error("Falta TELEGRAM_BOT_TOKEN en .env. Ejecuta 'npm run setup' primero.");
    }
    if (allowedUserIds.size === 0) {
      throw new Error("Falta TELEGRAM_ALLOWED_USER_ID numérico en .env. Ejecuta 'npm run setup' primero.");
    }
  }

  const herdrAppHome = merged.HERDR_APP_HOME || path.join(os.homedir(), ".config", "herdr-app");
  const coordinatorCliPath = path.join(herdrAppHome, "coordinator", "cli.mjs");
  const coordinatorStatePath = path.join(herdrAppHome, "data", "coordinator", "state.json");
  const sessionMemoryPath = path.join(herdrAppHome, "session-memory.json");
  const codexSessionsDir = merged.CODEX_SESSIONS_DIR || path.join(os.homedir(), ".codex", "sessions");

  return {
    rootDir,
    envPath,
    dataDir: path.join(rootDir, "data"),
    token,
    allowedUserIds,
    herdrAppHome,
    herdrAppBin: merged.HERDR_APP_BIN || resolveDefaultHerdrAppBin(),
    hcBin: merged.HC_BIN || "hc",
    ffmpegBin: merged.FFMPEG_BIN || "ffmpeg",
    pythonBin: merged.PYTHON_BIN || resolveDefaultPythonBin(rootDir),
    transcribeScriptPath: path.join(rootDir, "scripts", "transcribe.py"),
    ttsScriptPath: path.join(rootDir, "scripts", "tts.py"),
    whisperModel: merged.WHISPER_MODEL || "small",
    whisperLanguage: merged.WHISPER_LANGUAGE !== undefined ? String(merged.WHISPER_LANGUAGE).trim() : "es",
    whisperDevice: merged.WHISPER_DEVICE || "cpu",
    whisperComputeType: merged.WHISPER_COMPUTE_TYPE || "int8",
    ttsEngine: (merged.TTS_ENGINE || "edge").toLowerCase(),
    edgeVoice: merged.TTS_VOICE || "es-ES-AlvaroNeural",
    sapiVoice: merged.TTS_SAPI_VOICE || "Microsoft Sabina Desktop",
    pollTimeoutSec: Math.max(5, Math.min(50, Number(merged.BOT_POLL_TIMEOUT_SEC) || 25)),
    agentWaitTimeoutSec: Math.max(10, Math.min(900, Number(merged.AGENT_WAIT_TIMEOUT_SEC) || 240)),
    alertIntervalMs: Math.max(2000, Number(merged.ALERT_INTERVAL_MS) || 5000),
    autoSendVoice: parseBool(merged.AUTO_SEND_VOICE, false),
    alertsEnabled: parseBool(merged.ALERTS_ENABLED, true),
    autoVoiceReply: parseBool(merged.AUTO_VOICE_REPLY, false),
    coordinatorCliPath: fs.existsSync(coordinatorCliPath) ? coordinatorCliPath : null,
    coordinatorStatePath,
    sessionMemoryPath,
    codexSessionsDir,
  };
}
