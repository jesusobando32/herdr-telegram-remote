# Instrucciones para Agentes (Codex / Herdr)

Este repositorio implementa **Herdr Telegram Remote** sin dependencias externas de Node.js.

## Punteros de contexto
- **Instalación y personalización guiada para un usuario nuevo:** lee [AGENT_INSTALL.md](AGENT_INSTALL.md) antes de ejecutar comandos si alguien te pide instalar, configurar o adaptar este bot en su PC.
- **Estado vivo del proyecto y arquitectura actual:** lee [.agents/MEMORY.md](.agents/MEMORY.md) al iniciar cualquier tarea de desarrollo o recuperación.
- **Registro de decisiones de IA y recuperación ante cambio de PC:** consulta [docs/AI_WORKLOG.md](docs/AI_WORKLOG.md) y actualízalo tras cambios relevantes.

## Reglas de trabajo
- Mantén cero dependencias npm en `package.json` y compatibilidad con Node >= 20 ESM.
- Conserva intacta la privacidad: mantén `.env`, `.venv/` y `data/` fuera de Git, y solicita al usuario ejecutar `npm run setup` localmente en su terminal para que el token de `@BotFather` nunca quede en historiales de chat.
- Verifica siempre con `npm test` tras modificar `src/` o `scripts/`.
