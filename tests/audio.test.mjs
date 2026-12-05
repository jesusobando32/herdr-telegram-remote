import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { prepareTextForSpeech, synthesizeVoice } from "../src/audio.mjs";

test("prepareTextForSpeech strips code blocks, links, markdown, and limits length", () => {
  const input = [
    "Listo Jesús: mira `src/index.mjs` y [el repo](https://github.com/u/r).",
    "```js\nconsole.log('oculto');\n```",
    "**Todo** en orden.",
  ].join("\n");
  const clean = prepareTextForSpeech(input, 300);
  assert.equal(clean.includes("```"), false);
  assert.equal(clean.includes("https://"), false);
  assert.equal(clean.includes("console.log"), false);
  assert.match(clean, /el repo/);
  assert.match(clean, /Todo en orden/);
});

test("synthesizeVoice falls back to offline Windows SAPI when Edge-TTS fails", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-tg-audio-"));
  const outOgg = path.join(tmpDir, "reply.ogg");
  const called = [];

  const execFileFn = async (bin, args) => {
    called.push([path.basename(bin), ...args]);
    const joined = args.join(" ");
    if (joined.includes("tts.py")) {
      return { ok: false, code: 1, stdout: "", stderr: "network offline" };
    }
    if (bin.toLowerCase().includes("powershell")) {
      // Simulate creating WAV file via -OutPath
      const wavMatch = /OutWav\s+["']([^"']+)["']/.exec(joined) || args.find((a) => a.endsWith(".wav"));
      const wavTarget = args.find((a) => typeof a === "string" && a.endsWith(".wav"));
      if (wavTarget) fs.writeFileSync(wavTarget, "RIFF_WAV_DATA", "utf8");
      return { ok: true, code: 0, stdout: "", stderr: "" };
    }
    if (bin.toLowerCase().includes("ffmpeg")) {
      const target = args[args.length - 1];
      fs.writeFileSync(target, "OggS_DATA", "utf8");
      return { ok: true, code: 0, stdout: "", stderr: "" };
    }
    return { ok: false, code: 1, stdout: "", stderr: "unknown command" };
  };

  try {
    const res = await synthesizeVoice({
      text: "Prueba de **voz** automática.",
      outputOggPath: outOgg,
      ttsEngine: "edge",
      pythonBin: "python",
      ffmpegBin: "ffmpeg",
      execFileFn,
    });
    assert.equal(res.ok, true);
    assert.equal(res.engine, "sapi");
    assert.equal(fs.existsSync(outOgg), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
