import test from "node:test";
import assert from "node:assert/strict";
import {
  VOICE_PRESETS,
  WHISPER_MODELS,
  buildEnvFromAnswers,
  buildWindowsStartupVbs,
} from "../src/setup-helpers.mjs";

test("VOICE_PRESETS and WHISPER_MODELS expose clean defaults and choices", () => {
  assert.ok(WHISPER_MODELS.includes("small"));
  assert.ok(WHISPER_MODELS.includes("tiny"));
  assert.ok(VOICE_PRESETS.some((v) => v.id === "es-ES-AlvaroNeural"));
  assert.ok(VOICE_PRESETS.some((v) => v.id === "es-MX-DaliaNeural"));
  assert.ok(VOICE_PRESETS.some((v) => v.id === "es-VE-SebastianNeural"));
});

test("buildEnvFromAnswers produces valid defaults and applies custom user answers cleanly", () => {
  const defaults = buildEnvFromAnswers({
    token: "123:ABC",
    allowedUserId: "998877",
  });
  assert.equal(defaults.TELEGRAM_BOT_TOKEN, "123:ABC");
  assert.equal(defaults.TELEGRAM_ALLOWED_USER_ID, "998877");
  assert.equal(defaults.WHISPER_LANGUAGE, "es");
  assert.equal(defaults.WHISPER_MODEL, "small");
  assert.equal(defaults.AUTO_SEND_VOICE, "false");
  assert.equal(defaults.TTS_ENGINE, "edge");
  assert.equal(defaults.TTS_VOICE, "es-ES-AlvaroNeural");
  assert.equal(defaults.ALERTS_ENABLED, "true");
  assert.equal(defaults.AUTO_VOICE_REPLY, "false");

  const custom = buildEnvFromAnswers({
    token: "123:ABC",
    allowedUserId: "998877",
    language: "auto",
    whisperModel: "base",
    autoSendVoice: true,
    ttsEngine: "sapi",
    ttsVoice: "es-VE-SebastianNeural",
    alertsEnabled: false,
    autoVoiceReply: true,
  });
  assert.equal(custom.WHISPER_LANGUAGE, "");
  assert.equal(custom.WHISPER_MODEL, "base");
  assert.equal(custom.AUTO_SEND_VOICE, "true");
  assert.equal(custom.TTS_ENGINE, "sapi");
  assert.equal(custom.TTS_VOICE, "es-VE-SebastianNeural");
  assert.equal(custom.ALERTS_ENABLED, "false");
  assert.equal(custom.AUTO_VOICE_REPLY, "true");
});

test("buildWindowsStartupVbs builds hidden WScript launcher escaping quotes safely", () => {
  const vbs = buildWindowsStartupVbs(
    'C:\\Program Files\\nodejs\\node.exe',
    'C:\\Projects\\My "Test" Dir\\scripts\\daemon.mjs',
  );
  assert.match(vbs, /CreateObject\("WScript\.Shell"\)/);
  assert.match(vbs, /daemon\.mjs/);
  assert.match(vbs, /\bensure\b/);
  assert.match(vbs, /, 0, False/);
  // Escaped double quotes inside VBScript string
  assert.match(vbs, /""Test""/);
});
