export const WHISPER_MODELS = Object.freeze(["tiny", "base", "small", "medium"]);

export const VOICE_PRESETS = Object.freeze([
  { id: "es-ES-AlvaroNeural", label: "Español (Álvaro, masculino - recomendado)" },
  { id: "es-MX-DaliaNeural", label: "Español (Dalia, femenino MX)" },
  { id: "es-VE-SebastianNeural", label: "Español (Sebastián, masculino VE)" },
  { id: "en-US-GuyNeural", label: "Inglés (Guy, masculino US)" },
]);

/**
 * Builds the sanitized .env map from setup interview answers and existing overrides.
 */
export function buildEnvFromAnswers(answers = {}, existing = {}) {
  const rawLang = answers.language !== undefined ? String(answers.language).trim().toLowerCase() : (existing.WHISPER_LANGUAGE ?? "es");
  const whisperLanguage = rawLang === "auto" ? "" : rawLang;

  const rawModel = String(answers.whisperModel || existing.WHISPER_MODEL || "small").trim().toLowerCase();
  const whisperModel = WHISPER_MODELS.includes(rawModel) ? rawModel : "small";

  const rawTtsEngine = String(answers.ttsEngine || existing.TTS_ENGINE || "edge").trim().toLowerCase();
  const ttsEngine = ["edge", "sapi", "off"].includes(rawTtsEngine) ? rawTtsEngine : "edge";

  return {
    TELEGRAM_BOT_TOKEN: String(answers.token ?? existing.TELEGRAM_BOT_TOKEN ?? "").trim(),
    TELEGRAM_ALLOWED_USER_ID: String(answers.allowedUserId ?? existing.TELEGRAM_ALLOWED_USER_ID ?? "").trim(),
    WHISPER_MODEL: whisperModel,
    WHISPER_LANGUAGE: whisperLanguage,
    WHISPER_DEVICE: existing.WHISPER_DEVICE || "cpu",
    WHISPER_COMPUTE_TYPE: existing.WHISPER_COMPUTE_TYPE || "int8",
    TTS_ENGINE: ttsEngine,
    TTS_VOICE: String(answers.ttsVoice || existing.TTS_VOICE || "es-ES-AlvaroNeural").trim(),
    TTS_SAPI_VOICE: String(answers.sapiVoice || existing.TTS_SAPI_VOICE || "Microsoft Sabina Desktop").trim(),
    BOT_POLL_TIMEOUT_SEC: existing.BOT_POLL_TIMEOUT_SEC || "25",
    AGENT_WAIT_TIMEOUT_SEC: existing.AGENT_WAIT_TIMEOUT_SEC || "240",
    ALERT_INTERVAL_MS: existing.ALERT_INTERVAL_MS || "5000",
    AUTO_SEND_VOICE: String(
      answers.autoSendVoice !== undefined
        ? Boolean(answers.autoSendVoice)
        : (existing.AUTO_SEND_VOICE || "false") === "true",
    ),
    ALERTS_ENABLED: String(
      answers.alertsEnabled !== undefined
        ? Boolean(answers.alertsEnabled)
        : (existing.ALERTS_ENABLED ?? "true") !== "false",
    ),
    AUTO_VOICE_REPLY: String(
      answers.autoVoiceReply !== undefined
        ? Boolean(answers.autoVoiceReply)
        : (existing.AUTO_VOICE_REPLY || "false") === "true",
    ),
  };
}

function escapeVbs(value) {
  return String(value ?? "").replace(/"/g, '""');
}

/**
 * Generates a silent Windows Startup VBScript wrapper that launches daemon:ensure with no console window.
 */
export function buildWindowsStartupVbs(nodeBin, daemonScriptPath) {
  const cmd = `""${escapeVbs(nodeBin)}"" ""${escapeVbs(daemonScriptPath)}"" ensure`;
  return [
    'Set WshShell = CreateObject("WScript.Shell")',
    `WshShell.Run "${cmd}", 0, False`,
    "",
  ].join("\r\n");
}
