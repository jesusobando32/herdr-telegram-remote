# Memoria viva del proyecto · herdr-telegram-remote

## Qué es este proyecto
Control remoto privado por **Telegram** para **Herdr** (Antigravity, Codex y otros agentes IA CLI), construido sobre **Node.js >= 20 ESM sin dependencias npm** + entorno Python local (`.venv` con `faster-whisper` y `edge-tts`) + `ffmpeg`.

## Arquitectura actual (módulos clave)
- `src/config.mjs`: carga `.env` manualmente sin dependencias; resuelve binarios (`hc`, `herdr-app`, `ffmpeg`, `.venv` Python) y rutas de Herdr (`~/.config/herdr-app`, `~/.codex/sessions`) de forma portátil entre PCs.
- `src/redactor.mjs`: limpia secuencias ANSI, redacta tokens/JWT/API keys/URLs privadas antes de enviar a Telegram, escapa HTML y divide mensajes >4096 caracteres.
- `src/telegram-api.mjs`: cliente `fetch` directo para Bot API (long polling `getUpdates`, mensajes, inline keyboards, descarga de voz/fotos y envío `sendVoice`/`sendPhoto`).
- `src/herdr-bridge.mjs`: puente con `hc` y `herdr-app`:
  - Limpia `HC_TERMINAL_ID` y `HC_SCOPE` al invocar `hc` para evitar etiquetas `<hc from="...">`.
  - Normaliza prompts a una sola línea (`" | "`) para que Codex TUI no retenga pastes multilínea.
  - Detecta overlays modales cerrables de Codex (`←/→ day · esc back`, `Update available`) y envía `hc keys <t> esc` antes de escribir si está `idle`/`done`.
  - Trata `status: "done"` igual que `"idle"` al enviar y confirma con `hc keys <t> enter` si el turno no avanzó.
  - Lee cuota real local de Codex desde `rollout-*.jsonl` y se integra de forma opcional con `coordinator/cli.mjs` (aprobación de acciones sensibles y pausa/reanudación de `autoTick`), **sin puente con ChatGPT Instant**.
- `src/audio.mjs` + `scripts/transcribe.py` + `scripts/tts.py` + `scripts/sapi-tts.ps1`:
  - Transcripción local gratuita con `faster-whisper` (`cpu`, `int8`), decodificando vía `ffmpeg` a PCM s16le 16kHz mono para evitar incompatibilidades con versiones nuevas de `PyAV`.
  - Síntesis manos libres con `edge-tts` → `.ogg` Opus y respaldo automático offline con Windows SAPI (`System.Speech`).
- `src/bot-controller.mjs` + `src/reply-extractor.mjs` + `src/state.mjs`: menú inline táctil, flujo de texto, audio seguro/directo, extracción del último turno limpio (Antigravity `>`, Codex `›`, Claude Code `❯`/`⏺`), deduplicación de alertas por turno, fotos locales en `data/attachments/`, freno de emergencia (`Ctrl+C` + auto-tick), manos libres y monitor proactivo (`pollAlertsOnce`).
- `scripts/setup.mjs` + `src/setup-helpers.mjs`: asistente interactivo con `@BotFather`, autodetección de `user_id` y entrevista de personalización.
- `scripts/daemon.mjs` + `scripts/install-herdr.mjs` + `herdr-mod/`: ejecución desacoplada silenciosa (WMI `Win32_Process.Create` en Windows para sobrevivir al cierre del shell padre) y vinculación con Herdr (soporta tanto `mods/session-memory` como `--autostart`).

## Comandos principales
- `npm test` — Ejecuta la suite `node --test tests/*.test.mjs`.
- `npm run install:audio` — Crea `.venv` e instala `faster-whisper` y `edge-tts`.
- `npm run install:herdr` (o `node scripts/install-herdr.mjs --autostart`) — Instala el mod en Herdr y opcionalmente el arranque silencioso en Windows.
- `npm run setup` — Configura `.env` con `@BotFather` y preferencias personalizadas.
- `npm run daemon:start | stop | status | ensure` — Gestiona el proceso en segundo plano.

## Recuperación en otra computadora
Ver la guía paso a paso y el historial de decisiones en `docs/AI_WORKLOG.md` y `AGENT_INSTALL.md`. Ningún secreto o archivo local de estado vive en Git: tras clonar, basta con ejecutar `install:audio`, `install:herdr` y `setup`.

## Usage en Telegram

`/usage` consulta el mismo lector local que el panel Usage de Herdr y usa `agy usage --json` para Antigravity, con el dato manual como respaldo. Requiere el lector del layout Usage de Herdr (`mods/usage/read-quota.mjs`) con soporte para `--account` en el equipo que ejecuta el bot.
