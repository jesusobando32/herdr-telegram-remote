import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { REPO_ROOT } from "../src/config.mjs";

const appHome = process.env.HERDR_APP_HOME || path.join(os.homedir(), ".config", "herdr-app");
const registryPath = path.join(appHome, "telegram-remote.json");
const modDestDir = path.join(appHome, "mods", "telegram-remote");
const modSrcDir = path.join(REPO_ROOT, "herdr-mod");

fs.mkdirSync(appHome, { recursive: true });
fs.mkdirSync(modDestDir, { recursive: true });

fs.writeFileSync(
  registryPath,
  JSON.stringify(
    {
      repoDir: REPO_ROOT,
      daemonScript: path.join(REPO_ROOT, "scripts", "daemon.mjs"),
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
console.log(`✅ Mod instalado en ${modDestDir}`);
console.log("👉 Ahora el bot arrancará automáticamente en segundo plano al abrir Herdr (una vez ejecutado 'npm run setup').");
