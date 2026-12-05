import * as fs from "node:fs";
import * as readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { formatDotEnv, loadConfig, parseDotEnv } from "../src/config.mjs";
import { createTelegramClient } from "../src/telegram-api.mjs";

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
            await tg.sendMessage(uid, `✅ Herdr Telegram Remote vinculado correctamente a tu usuario (${allowedId}). Usa /menu para empezar.`).catch(() => {});
            break;
          }
        }
        if (allowedId) break;
      }
      if (!allowedId) {
        throw new Error("No recibí /start a tiempo. Vuelve a ejecutar 'npm run setup'.");
      }
    }

    const nextEnv = {
      TELEGRAM_BOT_TOKEN: token,
      TELEGRAM_ALLOWED_USER_ID: allowedId,
      WHISPER_MODEL: existing.WHISPER_MODEL || "small",
      WHISPER_LANGUAGE: existing.WHISPER_LANGUAGE || "es",
      WHISPER_DEVICE: existing.WHISPER_DEVICE || "cpu",
      WHISPER_COMPUTE_TYPE: existing.WHISPER_COMPUTE_TYPE || "int8",
      TTS_ENGINE: existing.TTS_ENGINE || "edge",
      TTS_VOICE: existing.TTS_VOICE || "es-ES-AlvaroNeural",
      TTS_SAPI_VOICE: existing.TTS_SAPI_VOICE || "Microsoft Sabina Desktop",
      BOT_POLL_TIMEOUT_SEC: existing.BOT_POLL_TIMEOUT_SEC || "25",
      AGENT_WAIT_TIMEOUT_SEC: existing.AGENT_WAIT_TIMEOUT_SEC || "240",
      ALERT_INTERVAL_MS: existing.ALERT_INTERVAL_MS || "5000",
      AUTO_SEND_VOICE: existing.AUTO_SEND_VOICE || "false",
      ALERTS_ENABLED: existing.ALERTS_ENABLED || "true",
      AUTO_VOICE_REPLY: existing.AUTO_VOICE_REPLY || "false",
    };

    fs.writeFileSync(config.envPath, formatDotEnv(nextEnv), "utf8");
    console.log(`\n✅ Archivo .env guardado en ${config.envPath}`);
    console.log("👉 Siguiente paso: inicia el bot con 'npm run daemon:start' (o reinicia Herdr para auto-arranque).");
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  console.error(`\n❌ ${err?.message ?? err}`);
  process.exit(1);
});
