import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { REPO_ROOT } from "../src/config.mjs";

const venvDir = path.join(REPO_ROOT, ".venv");
const pySys = process.platform === "win32" ? "python" : "python3";

if (!fs.existsSync(venvDir)) {
  console.log("Creando entorno virtual Python en .venv ...");
  execFileSync(pySys, ["-m", "venv", venvDir], { stdio: "inherit" });
}

const pipPy =
  process.platform === "win32"
    ? path.join(venvDir, "Scripts", "python.exe")
    : path.join(venvDir, "bin", "python");

console.log("Instalando faster-whisper y edge-tts en .venv ...");
execFileSync(pipPy, ["-m", "pip", "install", "--upgrade", "pip"], { stdio: "inherit" });
execFileSync(pipPy, ["-m", "pip", "install", "-r", path.join(REPO_ROOT, "requirements.txt")], {
  stdio: "inherit",
});
console.log("✅ Entorno de audio listo.");
