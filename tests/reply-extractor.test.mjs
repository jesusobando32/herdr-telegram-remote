import test from "node:test";
import assert from "node:assert/strict";
import { extractLatestAgentReply } from "../src/reply-extractor.mjs";

test("extracts only the latest Antigravity reply, stripping prior turns, Thought/Ran traces, and TUI chrome", () => {
  const raw = [
    "────────────────────────────────────────────────────────────",
    "> cUAL ES el 279?",
    "",
    "▸ Thought for 7s, 240 tokens",
    "",
    "  El PR #279 es el que acabamos de abrir hace un momento.",
    "",
    "────────────────────────────────────────────────────────────",
    "> Hola",
    "",
    "  ¡Hola, Jesús! ¿Cómo seguimos hoy? ¿Revisamos si Ronald o Kenneth respondieron algo, o le entramos",
    "  a alguno de los pendientes del backend?",
    "",
    "────────────────────────────────────────────────────────────────────────────────────────────────────",
    ">",
    "────────────────────────────────────────────────────────────────────────────────────────────────────",
    "? for shortcuts                                      auto · Orchestrator · Gemini 4 Neon · high",
  ].join("\n");

  const reply = extractLatestAgentReply(raw, { agent: "antigravity", userPrompt: "Hola" });
  assert.equal(reply.includes("279"), false);
  assert.equal(reply.includes("> Hola"), false);
  assert.equal(reply.includes("for shortcuts"), false);
  assert.equal(reply.includes("Gemini 4 Neon"), false);
  assert.equal(reply.includes("Thought for"), false);
  assert.match(reply, /¡Hola, Jesús! ¿Cómo seguimos hoy\?/);
  assert.match(reply, /pendientes del backend\?/);
});

test("strips Thought blocks and ● tool traces while keeping bullet lists inside Antigravity reply", () => {
  const raw = [
    "────────────────────────────────────────────────────────────",
    "> Revisa el estado del PR",
    "",
    "○ Thought for 24.6s (Identified the terminal workspace environment and coordinator components.)",
    "● Used ExitPlanMode (Created At: 2026-12-04T22:41:16-04:00)",
    "● Ran (node cli.mjs ask-peer --agent codex --text \"Ping...\") (ctrl+o to expand)",
    "",
    "  ¡Listo! Probado y confirmado:",
    "",
    "  • Conexión directa con Codex (t2): funcionó perfectamente.",
    "  • Sin cambios locales: no se editó ningún archivo.",
    "",
    "────────────────────────────────────────────────────────────",
    ">",
    "────────────────────────────────────────────────────────────",
    "? for shortcuts                auto · Orchestrator · Gemini 4 Neon · high",
  ].join("\n");

  const reply = extractLatestAgentReply(raw, { agent: "antigravity" });
  assert.equal(reply.includes("Thought for"), false);
  assert.equal(reply.includes("Used ExitPlanMode"), false);
  assert.equal(reply.includes("● Ran"), false);
  assert.equal(reply.includes("for shortcuts"), false);
  assert.match(reply, /¡Listo! Probado y confirmado:/);
  assert.match(reply, /• Conexión directa con Codex \(t2\): funcionó perfectamente\./);
  assert.match(reply, /• Sin cambios locales: no se editó ningún archivo\./);
});

test("extracts only the latest Codex reply without header, prompt, Worked timer, or footer", () => {
  const raw = [
    "",
    "  >_ OpenAI Codex (v0.174.0)",
    "     ~\\Desktop\\Escritorio\\Proyecto Desarrollo",
    "",
    "",
    "› Ping de prueba desde Antigravity en Herdr: responde en una sola línea.",
    "",
    "",
    "• Recibí el ping de Antigravity en esta pestaña visible de Herdr.",
    "",
    "  Worked for 2s • 10:41 PM",
    "",
    "",
    "",
    "› Ask Codex to do anything",
    "",
    "  GPT-6.2-Sol default · ~\\Desktop\\Escritorio\\Proyecto Desarrollo · Confirma recepción del ping",
    "  ← for agents · ? for shortcuts                                           ⚠ 2 warnings · f2 to view",
  ].join("\n");

  const reply = extractLatestAgentReply(raw, { agent: "codex" });
  assert.equal(reply, "Recibí el ping de Antigravity en esta pestaña visible de Herdr.");
});

test("falls back safely when no turn markers are present", () => {
  const raw = "Salida simple de terminal\nSin marcadores de TUI\nTELEGRAM_BOT_TOKEN=123456789:AAH_secret_value_12345678901234";
  const reply = extractLatestAgentReply(raw);
  assert.match(reply, /Salida simple de terminal/);
  assert.equal(reply.includes("AAH_secret_value_12345678901234"), false);
});

test("extracts only the latest Claude Code reply, stripping prior turns and TUI chrome", () => {
  const raw = [
    "────────────────────────────────────────────────────────────",
    "❯ viejo prompt",
    "",
    "⏺ Respuesta vieja de hace rato.",
    "────────────────────────────────────────────────────────────",
    "❯ Hola",
    "",
    "⏺ ¡Hola! ¿En qué te ayudo hoy?",
    "",
    "────────────────────────────────────────────────────────────",
    "❯ ",
    "────────────────────────────────────────────────────────────",
    "  ⏵⏵ accept edits on (shift+tab to cycle) · ? for shortcuts",
  ].join("\n");

  const reply = extractLatestAgentReply(raw, { agent: "claude" });
  assert.equal(reply, "¡Hola! ¿En qué te ayudo hoy?");
});

test("strips Claude Code tool calls and tree outputs while keeping final response", () => {
  const raw = [
    "❯ Corrige el bug en app.ts",
    "",
    "⏺ Read(src/app.ts)",
    "  ⎿  Read 42 lines",
    "",
    "⏺ Bash(npm test)",
    "  ⎿  5 passed",
    "",
    "⏺ Listo, corregí el bug en src/app.ts y pasaron las 5 pruebas.",
    "",
    "────────────────────────────────────────────────────────────",
    '❯ Try "refactor utils.ts"',
    "────────────────────────────────────────────────────────────",
    "  bypass permissions on (shift+tab to cycle)",
  ].join("\n");

  const reply = extractLatestAgentReply(raw, { agent: "claude" });
  assert.equal(reply, "Listo, corregí el bug en src/app.ts y pasaron las 5 pruebas.");
});
