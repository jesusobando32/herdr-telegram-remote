# Registro de Trabajo e Inteligencia Artificial (AI Worklog)

Documento vivo pensado para mantener trazabilidad técnica del proyecto y permitir que cualquier persona o asistente IA reconstruya, entienda y continúe el sistema en una computadora nueva si se formatea o cambia de equipo.

---

## 1. Decisiones de arquitectura

| Área | Decisión tomada | Por qué |
| --- | --- | --- |
| Transporte | Bot oficial de Telegram vía *long polling* (`getUpdates`) | Cero puertos abiertos, cero túneles públicos, funciona detrás de NAT/CGNAT y no arriesga baneo como WhatsApp no oficial. |
| Seguridad | Lista blanca numérica (`TELEGRAM_ALLOWED_USER_ID`) + `src/redactor.mjs` | Ignora a cualquier extraño y enmascara tokens, JWTs y URLs con contraseña antes de salir por Telegram. |
| Dependencias JS | Node.js >= 20 ESM nativo sin `node_modules` | Cero fricción de `npm install`, fácil de auditar y copiar entre máquinas. |
| Audio entrante (STT) | `faster-whisper` en CPU (`int8`) + `ffmpeg` PCM s16le | 100% gratis y local; funciona en cualquier PC sin requerir GPU NVIDIA/CUDA. |
| Audio saliente (TTS) | `edge-tts` → `.ogg` Opus con fallback a Windows SAPI (`System.Speech`) | Voz natural gratuita cuando hay internet y continuidad offline en Windows si falla la red. |
| Alcance | Sin puente a ChatGPT Instant en el teléfono | Mantener el control remoto enfocado en envío directo, audios, fotos, avisos, capturas y freno de emergencia. |
| Auto-arranque | Mod `herdr-mod/` + hook en `session-memory` o `--autostart` `.vbs` | Funciona tanto en Herdr con barra personalizada como en Herdr estándar recién instalado. |

---

## 2. Problemas reales detectados y resueltos durante pruebas

1. **Incompatibilidad `PyAV >= 16` con `faster-whisper 1.2.1` (`TypeError: open() got an unexpected keyword argument 'metadata_errors'`):**
   - *Solución en `scripts/transcribe.py`:* decodificar el audio con `ffmpeg` a PCM `s16le` 16 kHz mono y entregar el vector `numpy.float32` directo a `WhisperModel.transcribe(...)`, evitando `av.open(...)`.
2. **Etiquetado `<hc from="...">` cuando un proceso hereda variables de Herdr:**
   - *Solución en `src/herdr-bridge.mjs`:* limpiar `HC_TERMINAL_ID` y `HC_SCOPE` del `env` en llamadas a `hc` para enviar prompts puros desde el teléfono.
3. **Pastes multilínea retenidos y gráficos modales en Codex CLI:**
   - *Solución en `src/herdr-bridge.mjs`:* colapsar saltos de línea con `" | "`, detectar overlays (`←/→ day · esc back`, `Update available`) para enviar `Esc` cuando está `idle`/`done`, tratar pestañas `done` igual que `idle` y enviar `Enter` si el turno no avanzó.
4. **Idioma automático (`WHISPER_LANGUAGE=auto`):**
   - *Solución en `src/config.mjs` y `src/setup-helpers.mjs`:* respetar string vacío explícito (`WHISPER_LANGUAGE=`) sin sobreescribirlo con `"es"`.

---

## 3. Inventario de módulos

- `src/index.mjs`: arranque del bucle *long polling* y temporizador de avisos proactivos.
- `src/bot-controller.mjs`: máquina de interacciones Telegram (menús, texto, notas de voz, fotos, TTS, freno y alertas).
- `src/herdr-bridge.mjs`: abstracción sobre `hc`, `herdr-app`, cuota local de Codex e integración opcional con el coordinador local.
- `src/audio.mjs`: coordinación de `transcribe.py`, `tts.py`, `sapi-tts.ps1` y `ffmpeg`.
- `src/redactor.mjs`: limpieza ANSI, redacción de secretos, escape HTML y fragmentación de mensajes.
- `src/state.mjs`: persistencia atómica en `data/remote-state.json`.
- `src/setup-helpers.mjs`: presets de voces, modelos Whisper, armado de `.env` y generador de arranque silencioso en Windows.
- `scripts/`: `setup.mjs`, `daemon.mjs`, `install-audio.mjs`, `install-herdr.mjs`, `transcribe.py`, `tts.py`, `sapi-tts.ps1`.
- `herdr-mod/`: diálogo `Telegram Remote` para la paleta de comandos de Herdr.
- `tests/`: `audio.test.mjs`, `bot-controller.test.mjs`, `herdr-bridge.test.mjs`, `redactor.test.mjs`, `setup-config.test.mjs`.

---

## 4. Checklist de reconstrucción en una PC nueva (Disaster Recovery)

Si cambias de computadora o reinstalas el sistema:

1. Instala requisitos base: **Node.js >= 20**, **Python 3.10–3.13**, **ffmpeg**, **Git** y **Herdr** (`hc` en `PATH`).
2. Clona el repositorio:
   ```bash
   git clone https://github.com/jesusobando32/herdr-telegram-remote.git
   cd herdr-telegram-remote
   ```
3. Si quieres recuperar todo acompañado de tu IA (Antigravity, Codex o Claude Code), abre tu IA dentro de esta carpeta y dile:
   > *"Lee `AGENT_INSTALL.md` y `.agents/MEMORY.md`, revisa mi PC, hazme las preguntas de personalización y déjame todo instalado y probado."*
4. O de forma manual en terminal:
   ```bash
   npm run install:audio
   node scripts/install-herdr.mjs --autostart
   npm run setup
   npm test
   npm run daemon:start
   ```
5. Para respaldar también tus espacios, memoria de sesiones, layout y reglas globales de Herdr entre computadoras, recuerda respaldar por separado (en un repo **privado**) tu carpeta `~/.config/herdr-app` (excluyendo tokens/cachés si aplica).

---

## 5. Historial de hitos

- **v1.0.0:** Lanzamiento inicial completo (bot Telegram táctil, Whisper local, Edge-TTS/Windows SAPI, fotos, capturas Herdr, avisos proactivos, freno de emergencia, mod de Herdr y pruebas unitarias + smoke tests reales).
- **v1.1.0:** Entrevista de personalización en `npm run setup`, soporte universal `--autostart` para usuarios con Herdr estándar, protocolo `AGENT_INSTALL.md` + `AGENTS.md`/`CLAUDE.md` y registro de trabajo/recuperación en `.agents/MEMORY.md` + `docs/AI_WORKLOG.md`.
- **v1.2.0:** Extractor de última respuesta limpia (`src/reply-extractor.mjs`) con soporte para Antigravity, Codex y Claude Code (`❯`/`⏺`), deduplicación de alertas por turno, detección genérica de agentes en `hc ls`, y arranque persistente en Windows mediante WMI `Win32_Process.Create` (`scripts/daemon.mjs`).

## Usage en Telegram

`/usage` consulta el mismo lector local que el panel Usage de Herdr y usa `agy usage --json` para Antigravity, con el dato manual como respaldo. Requiere el lector del layout Usage de Herdr (`mods/usage/read-quota.mjs`) con soporte para `--account` en el equipo que ejecuta el bot.
