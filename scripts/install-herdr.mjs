import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { REPO_ROOT } from "../src/config.mjs";
import { buildWindowsStartupVbs } from "../src/setup-helpers.mjs";

const args = new Set(process.argv.slice(2));
const appHome = process.env.HERDR_APP_HOME || path.join(os.homedir(), ".config", "herdr-app");
const registryPath = path.join(appHome, "telegram-remote.json");
const modDestDir = path.join(appHome, "mods", "telegram-remote");
const modSrcDir = path.join(REPO_ROOT, "herdr-mod");
const daemonScript = path.join(REPO_ROOT, "scripts", "daemon.mjs");

function windowsStartupFile() {
  const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
  return path.join(appData, "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "herdr-telegram-remote.vbs");
}

if (args.has("--remove-autostart")) {
  const target = windowsStartupFile();
  if (fs.existsSync(target)) {
    fs.unlinkSync(target);
    console.log(`✅ Auto-arranque de Windows eliminado: ${target}`);
  } else {
    console.log("ℹ️ No había auto-arranque de Windows registrado.");
  }
  process.exit(0);
}

fs.mkdirSync(appHome, { recursive: true });
fs.mkdirSync(modDestDir, { recursive: true });

fs.writeFileSync(
  registryPath,
  JSON.stringify(
    {
      repoDir: REPO_ROOT,
      daemonScript,
      installedAt: new Date().toISOString(),
    },
    null,
    2,
  ),
  "utf8",
);

for (const file of ["mod.json", "main.js"]) {
  fs.copyFileSync(path.join(modSrcDir, file), path.join(modDestDir, file));
}

console.log(`✅ Registrado en ${registryPath}`);
console.log(`✅ Mod instalado en ${modDestDir} (ábrelo desde la paleta de comandos de Herdr: 'Telegram Remote')`);

const sessionModMain = path.join(appHome, "mods", "session-memory", "main.js");
const hasAutoHook = fs.existsSync(sessionModMain) && fs.readFileSync(sessionModMain, "utf8").includes("refreshTelegramRemote");

if (args.has("--autostart")) {
  if (process.platform === "win32") {
    const startupPath = windowsStartupFile();
    fs.mkdirSync(path.dirname(startupPath), { recursive: true });
    fs.writeFileSync(startupPath, buildWindowsStartupVbs(process.execPath, daemonScript), "utf8");
    console.log(`✅ Auto-arranque silencioso de Windows creado en: ${startupPath}`);
  } else {
    console.log("ℹ️ En Linux/macOS añade 'npm --prefix <repo> run daemon:ensure' a tu gestor de sesión o crontab @reboot.");
  }
} else if (!hasAutoHook) {
  console.log("ℹ️ Herdr estándar detectado: si quieres arranque automático silencioso al iniciar Windows, ejecuta:");
  console.log("   node scripts/install-herdr.mjs --autostart");
}

console.log("👉 Ejecuta 'npm run setup' para vincular tu bot de @BotFather y personalizar tus preferencias.");
