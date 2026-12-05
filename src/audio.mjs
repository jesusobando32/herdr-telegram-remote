import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { stripAnsi } from "./redactor.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_TRANSCRIBE_PY = path.resolve(__dirname, "..", "scripts", "transcribe.py");
const DEFAULT_TTS_PY = path.resolve(__dirname, "..", "scripts", "tts.py");
const DEFAULT_SAPI_PS1 = path.resolve(__dirname, "..", "scripts", "sapi-tts.ps1");

function defaultExecFileFn(bin, args, { timeoutMs = 120000 } = {}) {
  return new Promise((resolve) => {
    execFile(
      bin,
      args,
      { encoding: "utf8", timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          resolve({
            ok: false,
            code: typeof err.code === "number" ? err.code : 1,
            stdout: String(stdout ?? ""),
            stderr: String(stderr ?? err.message ?? ""),
          });
          return;
        }
        resolve({ ok: true, code: 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
      },
    );
  });
}

export function prepareTextForSpeech(text, maxChars = 700) {
  let clean = stripAnsi(text);
  clean = clean.replace(/```[\s\S]*?```/g, " (bloque de código omitido). ");
  clean = clean.replace(/`([^`]+)`/g, "$1");
  clean = clean.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, "$1");
  clean = clean.replace(/https?:\/\/\S+/g, "");
  clean = clean.replace(/[*_#>~]+/g, " ");
  clean = clean.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean;
  const cut = clean.slice(0, maxChars);
  const lastStop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf(" "));
  return (lastStop > Math.floor(maxChars * 0.5) ? cut.slice(0, lastStop + 1) : cut).trim();
}

export async function transcribeVoice({
  audioPath,
  pythonBin = "python",
  scriptPath = DEFAULT_TRANSCRIBE_PY,
  model = "small",
  language = "es",
  device = "cpu",
  computeType = "int8",
  ffmpegBin = "ffmpeg",
  execFileFn = defaultExecFileFn,
}) {
  const args = [
    scriptPath,
    "--audio",
    audioPath,
    "--model",
    model,
    "--language",
    language,
    "--device",
    device,
    "--compute-type",
    computeType,
    "--ffmpeg",
    ffmpegBin,
  ];
  const res = await execFileFn(pythonBin, args, { timeoutMs: 180000 });
  if (!res.ok) {
    return {
      ok: false,
      text: "",
      error: res.stderr || res.stdout || "Error ejecutando Whisper local. ¿Corriste 'npm run install:audio'?",
    };
  }
  try {
    const parsed = JSON.parse(res.stdout.trim());
    return {
      ok: Boolean(parsed.ok),
      text: String(parsed.text || "").trim(),
      language: parsed.language || language,
      error: parsed.error || null,
    };
  } catch {
    return { ok: false, text: "", error: `Salida inválida de transcripción: ${res.stdout}` };
  }
}

export async function synthesizeVoice({
  text,
  outputOggPath,
  ttsEngine = "edge",
  pythonBin = "python",
  ttsScriptPath = DEFAULT_TTS_PY,
  sapiScriptPath = DEFAULT_SAPI_PS1,
  edgeVoice = "es-ES-AlvaroNeural",
  sapiVoice = "Microsoft Sabina Desktop",
  ffmpegBin = "ffmpeg",
  execFileFn = defaultExecFileFn,
}) {
  const spokenText = prepareTextForSpeech(text, 750);
  if (!spokenText) {
    return { ok: false, path: null, engine: null, error: "No hay texto legible para convertir en voz." };
  }

  fs.mkdirSync(path.dirname(outputOggPath), { recursive: true });
  const baseTmp = outputOggPath.replace(/\.ogg$/i, "");
  const mp3Path = `${baseTmp}.mp3`;
  const wavPath = `${baseTmp}.wav`;
  const txtPath = `${baseTmp}.txt`;

  const cleanup = () => {
    for (const f of [mp3Path, wavPath, txtPath]) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch {}
    }
  };

  try {
    let generatedPath = null;
    let usedEngine = null;

    if (ttsEngine !== "sapi") {
      const edgeRes = await execFileFn(
        pythonBin,
        [ttsScriptPath, "--text", spokenText, "--voice", edgeVoice, "--output", mp3Path],
        { timeoutMs: 45000 },
      );
      if (edgeRes.ok) {
        generatedPath = mp3Path;
        usedEngine = "edge";
      }
    }

    if (!generatedPath) {
      fs.writeFileSync(txtPath, spokenText, "utf8");
      const psBin = process.platform === "win32" ? "powershell.exe" : "pwsh";
      const sapiRes = await execFileFn(
        psBin,
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", sapiScriptPath, txtPath, sapiVoice, wavPath],
        { timeoutMs: 30000 },
      );
      if (sapiRes.ok) {
        generatedPath = wavPath;
        usedEngine = "sapi";
      } else {
        return {
          ok: false,
          path: null,
          engine: null,
          error: sapiRes.stderr || "No se pudo sintetizar audio ni con Edge-TTS ni con SAPI.",
        };
      }
    }

    const ffRes = await execFileFn(
      ffmpegBin,
      ["-y", "-i", generatedPath, "-c:a", "libopus", "-b:a", "32k", "-vbr", "on", outputOggPath],
      { timeoutMs: 30000 },
    );
    if (!ffRes.ok || !fs.existsSync(outputOggPath)) {
      return { ok: false, path: null, engine: null, error: ffRes.stderr || "Error convirtiendo audio a OGG Opus." };
    }

    return { ok: true, path: outputOggPath, engine: usedEngine, error: null };
  } finally {
    cleanup();
  }
}
