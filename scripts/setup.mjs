import * as fs from "node:fs";
import * as readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { formatDotEnv, loadConfig, parseDotEnv } from "../src/config.mjs";
import { VOICE_PRESETS, WHISPER_MODELS, buildEnvFromAnswers } from "../src/setup-helpers.mjs";
import { createTelegramClient } from "../src/telegram-api.mjs";

function parseYesNo(raw, fallback) {
  const s = String(raw ?? "").trim().toLowerCase();
  if (!s) return fallback;
  if (["s", "si", "sí", "y", "yes", "on", "1", "true"].includes(s)) return true;
  if (["n", "no", "off", "0", "false"].includes(s)) return false;
  return fallback;
}

async function main() {
  const config = loadConfig({ requireCredentials: false });
  const existing = fs.existsSync(config.envPath) ? parseDotEnv(fs.readFileSync(config.envPath, "utf8")) : {};
  const rl = readline.createInterface({ input, output });

  try {
    console.log("\n=== Configuración de Herdr Telegram Remote ===\n");
    console.log("1. Abre Telegram y busca @BotFather");
    console.log("2. Envía /newbot, ponle nombre y copia el token que te entrega.\n");

    const promptToken = existing.TELEGRAM_BOT_TOKEN
      ? "Token de @BotFather (Enter para mantener el actual): "
      : "Pega aquí el token de @BotFather: ";
    const enteredToken = (await rl.question(promptToken)).trim();
    const token = enteredToken || existing.TELEGRAM_BOT_TOKEN || "";
    if (!token) {
      throw new Error("El token no puede quedar vacío.");
    }

    const tg = createTelegramClient(token);
    const me = await tg.getMe();
    console.log(`\n✅ Bot válido conectado: @${me.username} (${me.first_name})`);

    let allowedId = existing.TELEGRAM_ALLOWED_USER_ID || "";
    const manualOrAuto = (
      await rl.question(
        allowedId
          ? `ID numérico autorizado actual [${allowedId}] (Enter para mantener, o 'auto' para detectarlo): `
          : "Presiona Enter para detectar tu ID automáticamente enviando /start al bot (o escribe tu ID numérico): ",
      )
    ).trim();

    if (manualOrAuto && /^\d+$/.test(manualOrAuto)) {
      allowedId = manualOrAuto;
    } else if (!allowedId || manualOrAuto.toLowerCase() === "auto") {
      console.log(`\n👉 Ahora abre Telegram, busca @${me.username} y envíale /start (esperando hasta 90s)...`);
      const deadline = Date.now() + 90_000;
      let offset = 0;
      while (Date.now() < deadline) {
        const updates = await tg.getUpdates(offset, 10);
        for (const u of updates) {
          offset = u.update_id + 1;
          const uid = u.message?.from?.id || u.callback_query?.from?.id;
          const uname = u.message?.from?.username || u.message?.from?.first_name || "";
          if (uid) {
            allowedId = String(uid);
            console.log(`✅ Detectado tu usuario: ${uname} (ID: ${allowedId})`);
            await tg
              .sendMessage(
                uid,
                `✅ Herdr Telegram Remote vinculado correctamente a tu usuario (${allowedId}). Usa /menu para empezar.`,
              )
              .catch(() => {});
            break;
          }
        }
        if (allowedId) break;
      }
      if (!allowedId) {
        throw new Error("No recibí /start a tiempo. Vuelve a ejecutar 'npm run setup'.");
      }
    }

    console.log("\n--- Personalización rápida (pulsa Enter para dejar lo recomendado) ---\n");

    const curLang = existing.WHISPER_LANGUAGE !== undefined ? (existing.WHISPER_LANGUAGE || "auto") : "es";
    const langAns = (await rl.question(`1) Idioma de tus notas de voz (es / en / auto) [${curLang}]: `)).trim();
    const language = langAns || curLang;

    const curModel = existing.WHISPER_MODEL || "small";
    const modelAns = (await rl.question(`2) Modelo local Whisper (${WHISPER_MODELS.join(" / ")}) [${curModel}]: `))
      .trim()
      .toLowerCase();
    const whisperModel = WHISPER_MODELS.includes(modelAns) ? modelAns : curModel;

    const curAutoSend = existing.AUTO_SEND_VOICE === "true";
    const voiceModeAns = await rl.question(
      `3) Notas de voz: ¿enviar directo sin pedir confirmación? (s/n) [${curAutoSend ? "s" : "n"}]: `,
    );
    const autoSendVoice = parseYesNo(voiceModeAns, curAutoSend);

    const curTts = existing.TTS_ENGINE || "edge";
    const ttsAns = (await rl.question(`4) Motor de voz manos libres (edge / sapi / off) [${curTts}]: `))
      .trim()
      .toLowerCase();
    const ttsEngine = ["edge", "sapi", "off"].includes(ttsAns) ? ttsAns : curTts;

    let ttsVoice = existing.TTS_VOICE || VOICE_PRESETS[0].id;
    if (ttsEngine === "edge") {
      console.log("   Voces sugeridas:");
      VOICE_PRESETS.forEach((v, i) => console.log(`     ${i + 1}. ${v.id} — ${v.label}`));
      const voicePick = (await rl.question(`   Elige número (1-${VOICE_PRESETS.length}) o escribe el ID [${ttsVoice}]: `)).trim();
      const idx = Number(voicePick);
      if (Number.isInteger(idx) && idx >= 1 && idx <= VOICE_PRESETS.length) {
        ttsVoice = VOICE_PRESETS[idx - 1].id;
      } else if (voicePick) {
        ttsVoice = voicePick;
      }
    }

    const curAlerts = (existing.ALERTS_ENABLED ?? "true") !== "false";
    const alertsAns = await rl.question(
      `5) Avisos automáticos al terminar o bloquearse un agente (s/n) [${curAlerts ? "s" : "n"}]: `,
    );
    const alertsEnabled = parseYesNo(alertsAns, curAlerts);

    const curAutoVoiceReply = existing.AUTO_VOICE_REPLY === "true";
    const ttsAutoAns = await rl.question(
      `6) Modo manos libres automático en cada respuesta (s/n) [${curAutoVoiceReply ? "s" : "n"}]: `,
    );
    const autoVoiceReply = parseYesNo(ttsAutoAns, curAutoVoiceReply);

    const nextEnv = buildEnvFromAnswers(
      {
        token,
        allowedUserId: allowedId,
        language,
        whisperModel,
        autoSendVoice,
        ttsEngine,
        ttsVoice,
        alertsEnabled,
        autoVoiceReply,
      },
      existing,
    );

    fs.writeFileSync(config.envPath, formatDotEnv(nextEnv), "utf8");
    console.log(`\n✅ Archivo .env guardado en ${config.envPath}`);
    console.log("👉 Siguiente paso: inicia el bot con 'npm run daemon:start' (o reinicia Herdr si instalaste el auto-arranque).");
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  console.error(`\n❌ ${err?.message ?? err}`);
  process.exit(1);
});
