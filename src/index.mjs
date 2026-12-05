import * as fs from "node:fs";
import * as path from "node:path";
import { loadConfig } from "./config.mjs";
import { createStateStore } from "./state.mjs";
import { createTelegramClient } from "./telegram-api.mjs";
import { createHerdrBridge } from "./herdr-bridge.mjs";
import * as audio from "./audio.mjs";
import { createBotController } from "./bot-controller.mjs";

const logFileIdx = process.argv.indexOf("--log-file");
const LOG_FILE = logFileIdx >= 0 && process.argv[logFileIdx + 1] ? process.argv[logFileIdx + 1] : null;
if (LOG_FILE) {
  fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
}

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  if (LOG_FILE) {
    try {
      fs.appendFileSync(LOG_FILE, line, "utf8");
    } catch {}
  } else {
    process.stdout.write(line);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const config = loadConfig({ requireCredentials: true });
  const stateStore = createStateStore(path.join(config.dataDir, "remote-state.json"), {
    autoSendVoice: config.autoSendVoice,
    alertsEnabled: config.alertsEnabled,
    autoVoiceReply: config.autoVoiceReply,
  });

  const telegram = createTelegramClient(config.token);
  const bridge = createHerdrBridge({
    hcBin: config.hcBin,
    herdrAppBin: config.herdrAppBin,
    herdrAppHome: config.herdrAppHome,
    codexSessionsDir: config.codexSessionsDir,
    coordinatorCliPath: config.coordinatorCliPath,
    coordinatorStatePath: config.coordinatorStatePath,
    sessionMemoryPath: config.sessionMemoryPath,
  });

  const controller = createBotController({ config, telegram, bridge, audio, stateStore, logger: log });
  const me = await telegram.getMe();
  log(`Bot conectado como @${me.username} (usuarios autorizados: ${[...config.allowedUserIds].join(", ")})`);

  let stopping = false;
  const stop = () => {
    stopping = true;
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  const alertTimer = setInterval(() => {
    if (stopping) return;
    controller.pollAlertsOnce().catch((err) => log(`Error en monitor de avisos: ${err?.message ?? err}`));
  }, config.alertIntervalMs);
  alertTimer.unref?.();

  let backoffMs = 1000;
  while (!stopping) {
    try {
      const offset = stateStore.get().offset || 0;
      const updates = await telegram.getUpdates(offset, config.pollTimeoutSec);
      backoffMs = 1000;
      for (const upd of updates) {
        stateStore.update({ offset: upd.update_id + 1 });
        try {
          await controller.handleUpdate(upd);
        } catch (err) {
          log(`Error procesando update ${upd.update_id}: ${err?.message ?? err}`);
        }
      }
    } catch (err) {
      if (stopping) break;
      log(`Error en getUpdates: ${err?.message ?? err}`);
      await sleep(backoffMs);
      backoffMs = Math.min(30000, backoffMs * 2);
    }
  }

  clearInterval(alertTimer);
  log("Bot detenido limpiamente.");
}

main().catch((err) => {
  const msg = `Error fatal: ${err?.message ?? err}\n`;
  if (LOG_FILE) {
    try {
      fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${msg}`, "utf8");
    } catch {}
  }
  process.stderr.write(msg);
  process.exit(1);
});
