# Guía de Instalación y Personalización Guiada (para IAs)

Sigue este protocolo cuando el usuario clone este repositorio y te pida **"instálalo y adáptalo a mi Herdr"** (funciona tanto en Herdr estándar recién instalado como en setups personalizados).

---

## Fase 1 — Diagnóstico automático (solo lectura)

Ejecuta comprobaciones rápidas en la máquina del usuario antes de preguntar lo que ya es visible:

1. **Sistema operativo y binarios base:**
   - Verifica `node -v` (>= 20), `python --version` (o `python3`, ideal 3.10–3.13) y `ffmpeg -version`.
   - Verifica `hc ls --json` y `herdr-app --version` (en Windows suele estar en `%LOCALAPPDATA%\Programs\herdr-app\herdr-app.exe`).
2. **Estado de Herdr del usuario:**
   - Revisa `%USERPROFILE%\.config\herdr-app` (o `$HERDR_APP_HOME`) para ver si usa el layout estándar o un layout/mods propios (`mods/session-memory`, `coordinator/`, etc.).
   - Revisa qué agentes tiene abiertos o instalados (`antigravity`, `codex`, `claude`, etc.) mediante `hc ls --json`.
3. **Resumen al usuario:** infórmale en 3 líneas qué ya tiene listo y qué requisito falta instalar (por ejemplo `ffmpeg` o Python) antes de seguir.

---

## Fase 2 — Entrevista corta de personalización

Hazle al usuario estas preguntas concretas en una sola ronda (con valores recomendados por defecto para que pueda responder rápido):

1. **Notas de voz (Whisper local en CPU):**
   - ¿Qué idioma usas más? (`es` recomendado, `en`, o `auto`).
   - ¿Qué tamaño de modelo prefieres? (`tiny` ultraligero, `base` equilibrado, `small` recomendado por buena precisión en español).
   - ¿Prefieres **modo seguro** (el bot te muestra lo que entendió con botones `Enviar / Cancelar` — recomendado) o **modo directo** (lo manda apenas transcribe)?
2. **Respuestas en audio (Manos libres):**
   - ¿Qué voz prefieres?
     - **Edge-TTS + respaldo offline Windows SAPI** (recomendado; voces `es-ES-AlvaroNeural`, `es-MX-DaliaNeural`, `es-VE-SebastianNeural`, `en-US-GuyNeural`).
     - **Solo SAPI offline** (100% sin internet en Windows).
     - **Desactivado** (`off`).
   - ¿Quieres botón `[🔊 Escuchar]` bajo demanda (recomendado) o lectura automática en todas las respuestas (`AUTO_VOICE_REPLY=true`)?
3. **Notificaciones proactivas y arranque automático:**
   - ¿Activar avisos automáticos al teléfono cuando un agente termine o quede bloqueado? (`Sí` recomendado).
   - ¿Cómo prefiere el arranque automático?
     - Si ya usa el mod personalizado `session-memory` con barra inferior: integración automática al abrir Herdr.
     - Si usa Herdr estándar en Windows: registrar inicio silencioso con `node scripts/install-herdr.mjs --autostart`.
     - Manual con `npm run daemon:start` cuando vaya a salir.
4. **Agentes y privacidad:**
   - Confirmar si desea instalar/ajustar algún comando personalizado o límite de tiempo (`AGENT_WAIT_TIMEOUT_SEC`, default `240s`) según el tamaño de sus proyectos.

Espera a que el usuario confirme sus respuestas antes de modificar configuración.

---

## Fase 3 — Ejecución paso a paso y verificación

1. **Instalar entorno de audio local:**
   - Ejecuta `npm run install:audio` (crea `.venv` e instala `faster-whisper` + `edge-tts`).
2. **Vincular con Herdr:**
   - Si eligió arranque automático en Herdr estándar en Windows: ejecuta `node scripts/install-herdr.mjs --autostart`.
   - En otro caso: ejecuta `npm run install:herdr`.
   - Si tiene `herdr-app`, verifica el mod instalado: `herdr-app check "<HERDR_APP_HOME>/mods/telegram-remote"`.
3. **Configurar credenciales de forma segura (acción del humano en su terminal):**
   - **Nunca pidas al usuario que pegue su token de `@BotFather` en el chat.**
   - Indícale que abra una terminal en la carpeta del repo y ejecute `npm run setup`.
   - Ese asistente validará el token, detectará su `user_id` automáticamente cuando envíe `/start` al bot nuevo, y aplicará las respuestas elegidas en la entrevista dentro de `.env` (archivo ignorado por Git).
4. **Verificación obligatoria antes de darlo por listo:**
   - Ejecuta `npm test` → todas las pruebas deben aprobar (0 fallos).
   - Inicia el daemon con `npm run daemon:start` y confirma `running: true` con `npm run daemon:status`.
   - Pide al usuario que envíe `/menu` en Telegram para comprobar selector de espacios, texto, una nota de voz de prueba y `[🔊 Escuchar]`.

---

## Criterio de éxito
- El usuario controla sus espacios visibles de Herdr desde Telegram con texto, notas de voz y fotos.
- Sus secretos y `.env` jamás se versionan ni salen de su PC.
- El bot arranca silenciosamente según el método elegido en la entrevista.
