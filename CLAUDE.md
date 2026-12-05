# Instrucciones para Agentes (Antigravity / Claude Code)

Este repositorio implementa **Herdr Telegram Remote** (Node.js ESM sin dependencias npm + Python local para audio).

## Punteros de contexto
- **Si el usuario pide instalar o personalizar este bot en su computadora:** sigue paso a paso el protocolo de [AGENT_INSTALL.md](AGENT_INSTALL.md) (diagnóstico del entorno → entrevista corta de preferencias → instalación y verificación).
- **Si estás continuando el desarrollo o recuperando el proyecto en una PC nueva:** lee [.agents/MEMORY.md](.agents/MEMORY.md) primero y registra avances importantes en [docs/AI_WORKLOG.md](docs/AI_WORKLOG.md).

## Guardrails
- Respeta siempre la arquitectura sin puertos abiertos (*long polling* saliente) y la restricción por `TELEGRAM_ALLOWED_USER_ID`.
- Nunca pidas que el usuario pegue tokens reales en el chat ni los guardes en archivos rastreados; guíalo para correr `npm run setup` en su terminal.
- Ejecuta `npm test` después de cualquier cambio.
