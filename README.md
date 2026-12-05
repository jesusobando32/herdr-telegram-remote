# Herdr Telegram Remote

Control remoto privado en Telegram para **Herdr** (Antigravity, Codex y demás agentes), diseñado para usarlo desde el teléfono en la calle sin abrir puertos ni túneles públicos.

## Qué incluye

- **Selector táctil de destino:** elige espacio y agente con botones inline en Telegram (sin memorizar comandos).
- **Texto directo al agente:** envía mensajes en una sola línea (evitando pastes retenidos en Codex TUI, cerrando overlays modales con `Esc` y confirmando con `Enter`).
- **Notas de voz locales (gratis):** transcribe audio en español en tu propia PC usando `faster-whisper` (CPU `int8`, sin APIs de pago).
  - **Modo seguro (por defecto):** te muestra la transcripción con botones `[✅ Enviar]` / `[❌ Cancelar]`.
  - **Modo directo (`/voz`):** envía la nota de voz al instante tras transcribir.
- **Modo manos libres (respuestas en audio):** botón `[🔊 Escuchar]` debajo de cada respuesta o activación automática (`/manoslibres`). Usa **Edge-TTS** como voz principal y cae automáticamente a **Windows SAPI** offline (`Microsoft Sabina Desktop`) si no hay conexión.
- **Fotos desde el móvil:** manda capturas o fotos; se guardan localmente en `data/attachments/` y el agente recibe la ruta exacta para analizarlas.
- **Avisos automáticos al teléfono:** te avisa cuando un agente pasa de `working` a `done`/`idle`, cuando se bloquea, o cuando el coordinador local requiere aprobación humana (`[✅ Aprobar]` / `[❌ Rechazar]`).
- **Estado, cuotas y capturas:** `/estado` muestra espacios, terminales y cuota local de Codex; `/ver` lee la salida reciente redactando secretos; `/foto` envía una captura de la ventana actual de Herdr.
- **Freno de emergencia (`/freno`):** botón de `Ctrl+C` al agente activo y pausa/reanudación del auto-tick del coordinador.
- **Auto-arranque silencioso con Herdr:** se ejecuta en segundo plano sin ventana de consola mediante el mod `telegram-remote`.

## Requisitos

- Windows 10/11 (compatible también con Linux/macOS salvo el fallback de voz SAPI de Windows)
- [Herdr](https://herdr.dev) + `hc` en `PATH`
- **Node.js >= 20** (cero dependencias npm externas)
- **Python 3.10–3.13** y **`ffmpeg`** en `PATH` (para transcripción y audios `.ogg`)
- Una cuenta de Telegram (el bot solo responde a tu `TELEGRAM_ALLOWED_USER_ID`)

## Instalación rápida

```bash
git clone https://github.com/jesusobando32/herdr-telegram-remote.git
cd herdr-telegram-remote

# 1. Instalar entorno local de audio (.venv con faster-whisper + edge-tts)
npm run install:audio

# 2. Vincular con Herdr (instala el mod y activa arranque automático)
npm run install:herdr

# 3. Configurar tu bot privado de @BotFather (asistente guiado)
npm run setup

# 4. Iniciar en segundo plano (o simplemente reinicia Herdr)
npm run daemon:start
```

## Cómo crear tu bot en `@BotFather` (1 minuto)

1. Abre Telegram y busca `@BotFather`.
2. Envía `/newbot` y elige un nombre y un `@usuario_bot`.
3. Copia el token que te entrega y pégalo cuando `npm run setup` te lo pida.
4. Cuando el asistente te lo indique, abre tu bot nuevo y envíale `/start`: guardará automáticamente tu único `user_id` en `.env` e ignorará a cualquier otra persona.

## Comandos del bot en Telegram

- `/menu` — Panel táctil principal
- `/espacios` — Elegir espacio y agente destino
- `/estado` — Agentes vivos, turnos y cuota local de Codex
- `/ver` — Leer las últimas líneas de la pantalla del agente activo
- `/foto` — Captura actual de la ventana de Herdr
- `/voz` — Alternar confirmación o envío directo de notas de voz
- `/avisos` — Activar/pausar notificaciones proactivas
- `/manoslibres` — Activar/pausar lectura en voz alta automática
- `/freno` — Freno de emergencia (`Ctrl+C` / auto-tick)

## Seguridad

- `.env`, `.venv/` y `data/` están ignorados en `.gitignore`.
- Solo se aceptan actualizaciones de `TELEGRAM_ALLOWED_USER_ID`.
- Todas las lecturas de terminal pasan por `src/redactor.mjs` para enmascarar tokens, JWTs, headers `Bearer` y URLs con contraseña antes de salir hacia Telegram.
- El daemon corre exclusivamente por *long polling* saliente (`getUpdates`), sin puertos locales abiertos ni túneles públicos.

## Pruebas

```bash
npm test
```

## Licencia

MIT
