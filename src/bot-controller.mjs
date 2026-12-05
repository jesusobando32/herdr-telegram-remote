import * as fs from "node:fs";
import * as path from "node:path";
import { escapeHtml, redactSecrets, splitTelegramMessage } from "./redactor.mjs";
import { extractLatestAgentReply } from "./reply-extractor.mjs";

function statusIcon(status) {
  if (status === "working") return "🟢";
  if (status === "blocked") return "🔴";
  if (status === "done" || status === "idle") return "⚪";
  return "◽";
}

function clipTail(text, maxChars = 1400) {
  const s = String(text ?? "").trim();
  if (!s) return "(sin salida legible en pantalla)";
  if (s.length <= maxChars) return s;
  return `...\n${s.slice(-maxChars)}`;
}

export function createBotController({
  config,
  telegram,
  bridge,
  audio,
  stateStore,
  logger = () => {},
}) {
  const pendingVoices = new Map();
  const replyCache = new Map();
  const inFlightTerminals = new Set();
  const handledTurns = new Map();
  let seq = 0;

  function nextId(prefix) {
    seq += 1;
    return `${prefix}${Date.now().toString(36).slice(-4)}${seq}`;
  }

  function rememberReply(payload) {
    const id = nextId("r");
    replyCache.set(id, payload);
    if (replyCache.size > 40) {
      const oldest = replyCache.keys().next().value;
      replyCache.delete(oldest);
    }
    return id;
  }

  function rememberVoice(payload) {
    const id = nextId("v");
    pendingVoices.set(id, payload);
    if (pendingVoices.size > 20) {
      const oldest = pendingVoices.keys().next().value;
      pendingVoices.delete(oldest);
    }
    return id;
  }

  function targetLabel(target) {
    if (!target) return "Sin destino seleccionado";
    return `${target.spaceName} → ${target.agent} (${target.terminal})`;
  }

  function buildMainMenuKeyboard(st) {
    return {
      inline_keyboard: [
        [
          { text: "📁 Elegir espacio / agente", callback_data: "spaces" },
          { text: "📊 Estado y cuotas", callback_data: "status" },
        ],
        [
          {
            text: st.activeTarget ? `👁️ Ver ${st.activeTarget.agent}` : "👁️ Ver salida",
            callback_data: st.activeTarget ? `read:${st.activeTarget.terminal}` : "spaces",
          },
          { text: "📸 Captura Herdr", callback_data: "shot" },
        ],
        [
          { text: `🎙️ Auto-audio: ${st.autoSendVoice ? "ON" : "OFF"}`, callback_data: "toggle:voice" },
          { text: `🔔 Avisos: ${st.alertsEnabled ? "ON" : "OFF"}`, callback_data: "toggle:alerts" },
        ],
        [
          { text: `🔊 Manos libres: ${st.autoVoiceReply ? "ON" : "OFF"}`, callback_data: "toggle:tts" },
          { text: "🛑 Freno de emergencia", callback_data: "brake" },
        ],
      ],
    };
  }

  function buildMenuHeader(st) {
    return [
      "<b>Herdr Control Remoto</b>",
      `🎯 Destino actual: <b>${escapeHtml(targetLabel(st.activeTarget))}</b>`,
      "",
      "Envía texto, nota de voz o foto y irá directo al agente seleccionado.",
    ].join("\n");
  }

  async function sendVoiceSummary(chatId, text) {
    if (!audio?.synthesizeVoice || config.ttsEngine === "off") {
      if (config.ttsEngine === "off") {
        await telegram.sendMessage(chatId, "🔇 Las respuestas en voz están desactivadas (TTS_ENGINE=off).");
      }
      return;
    }
    const tmpOgg = path.join(config.dataDir, "tts", `reply-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.ogg`);
    try {
      const res = await audio.synthesizeVoice({
        text,
        outputOggPath: tmpOgg,
        ttsEngine: config.ttsEngine,
        pythonBin: config.pythonBin,
        ttsScriptPath: config.ttsScriptPath,
        edgeVoice: config.edgeVoice,
        sapiVoice: config.sapiVoice,
        ffmpegBin: config.ffmpegBin,
      });
      if (!res.ok) {
        await telegram.sendMessage(chatId, `⚠️ No pude generar audio: ${res.error || "error desconocido"}`);
        return;
      }
      await telegram.sendChatAction(chatId, "record_voice");
      await telegram.sendVoice(chatId, res.path, {
        caption: `🔊 Leído con ${res.engine === "sapi" ? "Windows offline" : "Edge-TTS"}`,
      });
    } finally {
      try {
        if (fs.existsSync(tmpOgg)) fs.unlinkSync(tmpOgg);
      } catch {}
    }
  }

  async function sendAgentResponse(chatId, { header, replyText = "", rawTail = "", bodyText = "", terminal, agent, forceVoice = false, completionNotice = false, status = null }) {
    const rawSource = rawTail || bodyText || "";
    const extracted =
      typeof replyText === "string" && replyText.trim()
        ? redactSecrets(replyText.trim())
        : extractLatestAgentReply(rawSource, { agent });
    const cleanReply = extracted || redactSecrets(rawSource).trim() || "(sin respuesta visible en pantalla)";
    const quotaExhausted = /^(?:[■⚠]️?\s*)?(?:You['’]ve hit your usage limit\b|Individual quota reached\b)/im.test(extracted || "");
    if (quotaExhausted || status === "error" || status === "blocked") {
      const heading = header.match(/<b>.*?<\/b>/)?.[0] ?? `<b>${escapeHtml(agent || terminal)}</b>`;
      const reason = quotaExhausted ? "Cuota agotada. Consulta /usage."
        : status === "blocked" ? "El agente quedó bloqueado." : "El agente se detuvo con un error.";
      header = `🔴 ${heading} · <b>Necesita tu atención.</b>\n${reason}`;
      completionNotice = true;
    }
    const cleanRaw = redactSecrets(rawSource || cleanReply);

    let preview = cleanReply;
    if (completionNotice) {
      const firstLine = Array.from((extracted || "").trim().split(/\r?\n/, 1)[0].trim());
      preview = firstLine.length > 140
        ? `${firstLine.slice(0, 139).join("").trimEnd()}…`
        : firstLine.join("");
    } else if (cleanReply.length > 3200) {
      preview = `${cleanReply.slice(0, 3000).trimEnd()}\n\n… (pulsa 'Ver completo' para leer todo)`;
    }
    const full = preview ? `${header}\n\n${escapeHtml(preview)}` : header;
    const replyId = rememberReply({ text: cleanReply, rawTail: cleanRaw, terminal, agent });

    const kb = {
      inline_keyboard: [
        [
          { text: "📄 Ver completo", callback_data: `more:${replyId}` },
          { text: "🔊 Escuchar", callback_data: `speak:${replyId}` },
        ],
        [
          ...(!completionNotice ? [
            { text: "🖥️ Terminal cruda", callback_data: `raw:${replyId}` },
            { text: "🛑 Interrumpir", callback_data: `brake:interrupt:${terminal}` },
          ] : []),
          { text: "📋 Menú", callback_data: "menu" },
        ],
      ],
    };

    await telegram.sendMessage(chatId, full, { parse_mode: "HTML", reply_markup: kb });
    if (forceVoice || stateStore.get().autoVoiceReply) {
      await sendVoiceSummary(chatId, cleanReply);
    }
  }

  async function showSpacesPicker(chatId, messageId = null) {
    const ls = await bridge.listSpacesAndAgents();
    if (!ls.ok || ls.spaces.length === 0) {
      const text = "No detecté espacios con agentes vivos en Herdr ahora mismo.";
      if (messageId) {
        await telegram.editMessageText(chatId, messageId, text, { reply_markup: buildMainMenuKeyboard(stateStore.get()) });
      } else {
        await telegram.sendMessage(chatId, text, { reply_markup: buildMainMenuKeyboard(stateStore.get()) });
      }
      return;
    }

    const rows = ls.spaces.map((sp) => [
      {
        text: `📁 ${sp.name} (${sp.agents.length})`,
        callback_data: `sp:${sp.id}`,
      },
    ]);
    rows.push([{ text: "⬅️ Menú principal", callback_data: "menu" }]);
    const msg = "<b>Elige el espacio de Herdr:</b>";
    const opts = { parse_mode: "HTML", reply_markup: { inline_keyboard: rows } };
    if (messageId) {
      await telegram.editMessageText(chatId, messageId, msg, opts);
    } else {
      await telegram.sendMessage(chatId, msg, opts);
    }
  }

  async function showSpaceAgents(chatId, spaceId, messageId = null) {
    const ls = await bridge.listSpacesAndAgents();
    const sp = ls.spaces.find((s) => s.id === spaceId);
    if (!sp) {
      await showSpacesPicker(chatId, messageId);
      return;
    }
    const rows = sp.agents.map((ag) => [
      {
        text: `${statusIcon(ag.status)} ${ag.agent} (${ag.address}) · ${ag.status}`,
        callback_data: `ag:${sp.id}:${ag.address}`,
      },
    ]);
    rows.push([
      { text: "⬅️ Espacios", callback_data: "spaces" },
      { text: "📋 Menú", callback_data: "menu" },
    ]);
    const text = `<b>${escapeHtml(sp.name)}</b>\nElige a qué agente quieres enviar tus mensajes:`;
    const opts = { parse_mode: "HTML", reply_markup: { inline_keyboard: rows } };
    if (messageId) {
      await telegram.editMessageText(chatId, messageId, text, opts);
    } else {
      await telegram.sendMessage(chatId, text, opts);
    }
  }

  async function showUsage(chatId) {
    const usage = await bridge.getPanelUsage();
    if (!usage) {
      await telegram.sendMessage(chatId, "No pude leer el panel Usage de Herdr.");
      return;
    }

    const now = Date.now();
    const row = (label, quota) => {
      const heading = `<b>${label}</b>`;
      if (quota?.disabled) return `${heading} · Deshabilitada`;
      const resetMs = Date.parse(quota?.resetsAt) - now;
      if (quota?.expired || resetMs <= 0) return `${heading} · Ventana vencida`;
      if (!Number.isFinite(quota?.remainingPct)) return `${heading} · Sin dato`;

      const percent = quota.remainingPct;
      const filled = Math.min(10, Math.max(0, Math.round(percent / 10)));
      const bar = "█".repeat(filled) + "░".repeat(10 - filled);
      const usageLine = `${heading} <code>${bar}</code> <b>${percent}%</b> restante`;
      if (!Number.isFinite(resetMs)) return usageLine;

      const minutes = Math.ceil(resetMs / 60000);
      const hours = Math.floor(minutes / 60);
      const remainder = minutes % 60;
      const days = Math.floor(hours / 24);
      const remainingHours = hours % 24;
      const duration = days
        ? [`${days} ${days === 1 ? "día" : "días"}`, remainingHours && `${remainingHours} h`].filter(Boolean).join(" y ")
        : [hours && `${hours} h`, remainder && `${remainder} min`].filter(Boolean).join(" ");
      return `${usageLine}\nReinicio en <b>${duration}</b>`;
    };
    const codex = usage.codex;
    const sections = [
      "<b>Usage de Herdr</b>",
      [
        `<b>Codex${codex?.planType ? ` · ${escapeHtml(codex.planType)}` : ""}</b>`,
        row("5 horas", codex?.primary),
        row("7 días", codex?.secondary),
      ].join("\n"),
      "<b>Antigravity</b>",
    ];
    for (const group of usage.agyGroups ?? []) {
      sections.push([
        `<b>${escapeHtml(group.name)}</b>`,
        row("5 horas", group.windows.primary),
        row("7 días", group.windows.secondary),
      ].join("\n"));
    }
    if (!usage.agyGroups?.length) {
      const manual = usage.antigravity;
      sections.push(manual?.source === "manual" ? [
        "Dato manual",
        row("Principal", manual.primary),
        row("Semanal", manual.secondary),
      ].join("\n") : "Sin dato de cuota");
    }
    await telegram.sendMessage(chatId, sections.join("\n\n"), { parse_mode: "HTML" });
  }

  async function showStatusAndQuota(chatId, messageId = null) {
    const [ls, usage, coord] = await Promise.all([
      bridge.listSpacesAndAgents(),
      bridge.getPanelUsage(),
      bridge.getCoordinatorInfo(),
    ]);
    const lines = ["<b>📊 Estado de Herdr y Cuotas</b>", ""];
    const now = Date.now();
    const remaining = (quota) => {
      if (quota?.disabled) return "deshabilitada";
      if (quota?.expired || Date.parse(quota?.resetsAt) <= now) return "sin dato";
      return Number.isFinite(quota?.remainingPct) ? `${quota.remainingPct}% libre` : "sin dato";
    };
    const summary = (quota) => `${remaining(quota?.primary)} (5 h) · ${remaining(quota?.secondary)} (semana)`;
    const gemini = usage?.agyGroups?.find(({ name }) => /\bgemini\b/i.test(name));
    lines.push(
      `⚡ <b>Codex</b>: ${summary(usage?.codex)}`,
      `<b>Antigravity · Gemini</b>: ${summary(gemini?.windows)}`,
    );
    if (coord?.available) {
      lines.push(`🧭 <b>Auto-tick coordinador:</b> ${coord.autoTick ? "ON" : "OFF"} · pendientes aprobación: ${coord.awaitingApproval.length}`);
    }
    lines.push("");

    for (const sp of ls.spaces) {
      lines.push(`📁 <b>${escapeHtml(sp.name)}</b>`);
      for (const ag of sp.agents) {
        lines.push(`  ${statusIcon(ag.status)} <code>${escapeHtml(ag.address)}</code> · ${escapeHtml(ag.agent)} (${escapeHtml(ag.status)}, turno ${ag.turn})`);
      }
    }

    const kb = {
      inline_keyboard: [
        [
          { text: "🔄 Actualizar", callback_data: "status" },
          { text: "📁 Cambiar agente", callback_data: "spaces" },
        ],
        [{ text: "📋 Menú principal", callback_data: "menu" }],
      ],
    };
    const out = lines.join("\n");
    if (messageId) {
      await telegram.editMessageText(chatId, messageId, out, { parse_mode: "HTML", reply_markup: kb }).catch(async () => {
        await telegram.sendMessage(chatId, out, { parse_mode: "HTML", reply_markup: kb });
      });
    } else {
      await telegram.sendMessage(chatId, out, { parse_mode: "HTML", reply_markup: kb });
    }
  }

  async function showBrakeMenu(chatId, messageId = null) {
    const st = stateStore.get();
    const coord = await bridge.getCoordinatorInfo();
    const rows = [];
    if (st.activeTarget) {
      rows.push([
        {
          text: `🛑 Enviar Ctrl+C a ${st.activeTarget.agent} (${st.activeTarget.terminal})`,
          callback_data: `brake:interrupt:${st.activeTarget.terminal}`,
        },
      ]);
    }
    if (coord?.available) {
      rows.push([
        {
          text: coord.autoTick ? "⏸️ Pausar Auto-tick del coordinador" : "▶️ Reanudar Auto-tick del coordinador",
          callback_data: "brake:autotick",
        },
      ]);
    }
    rows.push([{ text: "⬅️ Menú principal", callback_data: "menu" }]);
    const text = "<b>🛑 Freno de emergencia</b>\nÚsalo para detener al agente activo o pausar el coordinador automático:";
    const opts = { parse_mode: "HTML", reply_markup: { inline_keyboard: rows } };
    if (messageId) {
      await telegram.editMessageText(chatId, messageId, text, opts);
    } else {
      await telegram.sendMessage(chatId, text, opts);
    }
  }

  async function sendScreenshot(chatId) {
    const shotPath = path.join(config.dataDir, `herdr-shot-${Date.now()}.png`);
    try {
      await telegram.sendChatAction(chatId, "upload_photo");
      const res = await bridge.captureHerdrScreenshot(shotPath);
      if (!res.ok) {
        await telegram.sendMessage(chatId, `⚠️ ${res.error || "No pude tomar la captura de Herdr."}`);
        return;
      }
      await telegram.sendPhoto(chatId, res.path, { caption: "📸 Ventana actual de Herdr" });
    } finally {
      try {
        if (fs.existsSync(shotPath)) fs.unlinkSync(shotPath);
      } catch {}
    }
  }

  async function forwardPromptToActiveTarget(chatId, promptText) {
    const st = stateStore.get();
    if (!st.activeTarget?.terminal) {
      await telegram.sendMessage(chatId, "Primero elige en qué espacio y agente quieres trabajar:");
      await showSpacesPicker(chatId);
      return;
    }

    const { terminal, agent, spaceName, spaceId } = st.activeTarget;
    await telegram.sendMessage(chatId, `📤 Enviando a <b>${escapeHtml(spaceName)} → ${escapeHtml(agent)}</b> (<code>${escapeHtml(terminal)}</code>)...`, {
      parse_mode: "HTML",
    });
    await telegram.sendChatAction(chatId, "typing");

    inFlightTerminals.add(terminal);
    let res;
    try {
      res = await bridge.sendPromptToAgent(terminal, promptText, {
        wait: true,
        timeoutSec: config.agentWaitTimeoutSec,
        readLines: 180,
      });

      if (res.ok) {
        const resolvedTurn =
          typeof res.finalTurn === "number"
            ? res.finalTurn
            : (typeof res.sendData?.turn === "number" ? res.sendData.turn + 1 : null);
        if (resolvedTurn !== null) {
          handledTurns.set(terminal, resolvedTurn);
        }
        stateStore.update((cur) => ({
          ...cur,
          lastAgentStates: {
            ...(cur.lastAgentStates || {}),
            [terminal]: {
              ...(cur.lastAgentStates?.[terminal] || {}),
              status: res.finalStatus || "idle",
              turn: resolvedTurn ?? cur.lastAgentStates?.[terminal]?.turn ?? 0,
              spaceId,
              spaceName,
              agent: res.agent || agent,
            },
          },
        }));
      }
    } finally {
      inFlightTerminals.delete(terminal);
    }

    if (!res.ok) {
      if (res.skippedBusy) {
        await telegram.sendMessage(
          chatId,
          `⏳ <b>${escapeHtml(agent)} (${escapeHtml(terminal)})</b> está trabajando ahora mismo. Puedes esperar su aviso automático o usar <b>Freno de emergencia</b>.`,
          {
            parse_mode: "HTML",
            reply_markup: {
              inline_keyboard: [
                [
                  { text: "👁️ Ver avance", callback_data: `read:${terminal}` },
                  { text: "🛑 Interrumpir", callback_data: `brake:interrupt:${terminal}` },
                ],
              ],
            },
          },
        );
        return;
      }
      await telegram.sendMessage(chatId, `⚠️ Error al enviar a ${terminal}: ${res.error || "fallo desconocido"}`);
      return;
    }

    await sendAgentResponse(chatId, {
      header: res.waitOk
        ? `✅ <b>${escapeHtml(spaceName)} → ${escapeHtml(agent)}</b>:`
        : `⏱️ Avance en <b>${escapeHtml(spaceName)} → ${escapeHtml(agent)}</b>:`,
      replyText: res.reply,
      rawTail: res.tail,
      terminal,
      agent: res.agent || agent,
      status: res.finalStatus,
    });
  }

  async function handleVoiceMessage(chatId, message) {
    const fileId = message.voice?.file_id || message.audio?.file_id;
    const ext = message.voice ? ".ogg" : ".mp3";
    const tmpAudio = path.join(config.dataDir, "audio", `in-${Date.now()}-${Math.random().toString(36).slice(2, 6)}${ext}`);

    try {
      await telegram.sendChatAction(chatId, "typing");
      await telegram.downloadFile(fileId, tmpAudio);
      const tr = await audio.transcribeVoice({
        audioPath: tmpAudio,
        pythonBin: config.pythonBin,
        scriptPath: config.transcribeScriptPath,
        model: config.whisperModel,
        language: config.whisperLanguage,
        device: config.whisperDevice,
        computeType: config.whisperComputeType,
        ffmpegBin: config.ffmpegBin,
      });

      if (!tr.ok || !tr.text) {
        await telegram.sendMessage(chatId, `⚠️ No pude transcribir el audio: ${tr.error || "audio vacío"}`);
        return;
      }

      const st = stateStore.get();
      if (st.autoSendVoice) {
        await telegram.sendMessage(chatId, `🎙️ <i>"${escapeHtml(tr.text)}"</i>`, { parse_mode: "HTML" });
        await forwardPromptToActiveTarget(chatId, tr.text);
        return;
      }

      const draftId = rememberVoice({ text: tr.text });
      await telegram.sendMessage(
        chatId,
        `🎙️ <b>Escuché:</b>\n${escapeHtml(tr.text)}\n\n🎯 Destino: <b>${escapeHtml(targetLabel(st.activeTarget))}</b>`,
        {
          parse_mode: "HTML",
          reply_markup: {
            inline_keyboard: [
              [
                { text: "✅ Enviar", callback_data: `voice:send:${draftId}` },
                { text: "❌ Cancelar", callback_data: `voice:cancel:${draftId}` },
              ],
            ],
          },
        },
      );
    } finally {
      try {
        if (fs.existsSync(tmpAudio)) fs.unlinkSync(tmpAudio);
      } catch {}
    }
  }

  async function handlePhotoMessage(chatId, message) {
    const photos = Array.isArray(message.photo) ? message.photo : [];
    const largest = photos[photos.length - 1];
    if (!largest?.file_id) return;

    const attachDir = path.join(config.dataDir, "attachments");
    const dest = path.join(attachDir, `photo-${Date.now()}.jpg`);
    await telegram.downloadFile(largest.file_id, dest);

    // Prune old attachments beyond 30 files
    try {
      const entries = fs.readdirSync(attachDir).sort();
      for (const old of entries.slice(0, Math.max(0, entries.length - 30))) {
        fs.unlinkSync(path.join(attachDir, old));
      }
    } catch {}

    const caption = String(message.caption || "").trim() || "Analiza esta imagen que te envío desde el teléfono.";
    const prompt = `[Imagen adjunta guardada en "${dest}"] ${caption}`;
    await forwardPromptToActiveTarget(chatId, prompt);
  }

  async function handleCallback(cq) {
    const userId = Number(cq.from?.id);
    if (!config.allowedUserIds.has(userId)) {
      return { handled: false, unauthorized: true };
    }

    const chatId = cq.message?.chat?.id;
    const messageId = cq.message?.message_id;
    const data = String(cq.data || "");
    stateStore.update({ ownerChatId: chatId });

    await telegram.answerCallbackQuery(cq.id).catch(() => {});

    if (data === "menu") {
      const st = stateStore.get();
      await telegram.editMessageText(chatId, messageId, buildMenuHeader(st), {
        parse_mode: "HTML",
        reply_markup: buildMainMenuKeyboard(st),
      });
      return { handled: true };
    }

    if (data === "spaces") {
      await showSpacesPicker(chatId, messageId);
      return { handled: true };
    }

    if (data.startsWith("sp:")) {
      await showSpaceAgents(chatId, data.slice(3), messageId);
      return { handled: true };
    }

    if (data.startsWith("ag:")) {
      const [, spaceId, terminal] = data.split(":");
      const ls = await bridge.listSpacesAndAgents();
      const sp = ls.spaces.find((s) => s.id === spaceId);
      const ag = sp?.agents.find((a) => a.address === terminal);
      if (!sp || !ag) {
        await showSpacesPicker(chatId, messageId);
        return { handled: true };
      }
      const next = stateStore.update({
        activeTarget: { spaceId: sp.id, spaceName: sp.name, terminal: ag.address, agent: ag.agent },
      });
      await telegram.editMessageText(chatId, messageId, buildMenuHeader(next), {
        parse_mode: "HTML",
        reply_markup: buildMainMenuKeyboard(next),
      });
      return { handled: true };
    }

    if (data === "status") {
      await showStatusAndQuota(chatId, messageId);
      return { handled: true };
    }

    if (data === "shot") {
      await sendScreenshot(chatId);
      return { handled: true };
    }

    if (data.startsWith("read:")) {
      const terminal = data.slice(5);
      const res = await bridge.readTerminal(terminal, 180);
      if (!res.ok) {
        await telegram.sendMessage(chatId, `⚠️ ${res.error}`);
        return { handled: true };
      }
      const stNow = stateStore.get();
      const agent = stNow.lastAgentStates?.[terminal]?.agent || stNow.activeTarget?.agent || null;
      await sendAgentResponse(chatId, {
        header: `👁️ <b>Última salida de ${escapeHtml(terminal)}:</b>`,
        rawTail: res.text,
        terminal,
        agent,
      });
      return { handled: true };
    }

    if (data.startsWith("more:")) {
      const entry = replyCache.get(data.slice(5));
      if (!entry?.text) {
        await telegram.sendMessage(chatId, "Ese fragmento expiró. Usa 'Ver salida' para leer la pantalla actual.");
        return { handled: true };
      }
      const chunks = splitTelegramMessage(entry.text, 3400);
      for (const ch of chunks) {
        await telegram.sendMessage(chatId, escapeHtml(ch), { parse_mode: "HTML" });
      }
      return { handled: true };
    }

    if (data.startsWith("raw:")) {
      const entry = replyCache.get(data.slice(4));
      if (!entry?.rawTail) {
        await telegram.sendMessage(chatId, "Ese fragmento expiró. Usa 'Ver salida' para leer la terminal actual.");
        return { handled: true };
      }
      const chunks = splitTelegramMessage(entry.rawTail, 3400);
      for (const ch of chunks) {
        await telegram.sendMessage(chatId, `<pre>${escapeHtml(ch)}</pre>`, { parse_mode: "HTML" });
      }
      return { handled: true };
    }

    if (data.startsWith("speak:")) {
      const entry = replyCache.get(data.slice(6));
      if (!entry?.text) {
        await telegram.sendMessage(chatId, "Ese mensaje expiró. Pide 'Ver salida' para leerlo en voz alta.");
        return { handled: true };
      }
      await sendVoiceSummary(chatId, entry.text);
      return { handled: true };
    }

    if (data === "toggle:voice" || data === "toggle:alerts" || data === "toggle:tts") {
      const st = stateStore.get();
      const patch =
        data === "toggle:voice"
          ? { autoSendVoice: !st.autoSendVoice }
          : data === "toggle:alerts"
            ? { alertsEnabled: !st.alertsEnabled }
            : { autoVoiceReply: !st.autoVoiceReply };
      const next = stateStore.update(patch);
      await telegram.editMessageText(chatId, messageId, buildMenuHeader(next), {
        parse_mode: "HTML",
        reply_markup: buildMainMenuKeyboard(next),
      });
      return { handled: true };
    }

    if (data.startsWith("voice:send:")) {
      const draftId = data.slice(11);
      const draft = pendingVoices.get(draftId);
      pendingVoices.delete(draftId);
      if (!draft?.text) {
        await telegram.sendMessage(chatId, "El borrador de audio expiró; envía otro audio.");
        return { handled: true };
      }
      await telegram.editMessageText(chatId, messageId, `✅ Enviando transcripción:\n<i>${escapeHtml(draft.text)}</i>`, {
        parse_mode: "HTML",
      });
      await forwardPromptToActiveTarget(chatId, draft.text);
      return { handled: true };
    }

    if (data.startsWith("voice:cancel:")) {
      pendingVoices.delete(data.slice(13));
      await telegram.editMessageText(chatId, messageId, "❌ Audio cancelado.");
      return { handled: true };
    }

    if (data === "brake") {
      await showBrakeMenu(chatId, messageId);
      return { handled: true };
    }

    if (data.startsWith("brake:interrupt:")) {
      const terminal = data.slice(16);
      const res = await bridge.interruptAgent(terminal);
      await telegram.sendMessage(
        chatId,
        res.ok ? `🛑 Enviado Ctrl+C a <code>${escapeHtml(terminal)}</code>.` : `⚠️ No pude interrumpir ${terminal}: ${res.error}`,
        { parse_mode: "HTML" },
      );
      return { handled: true };
    }

    if (data === "brake:autotick") {
      const res = await bridge.toggleAutoTick();
      await telegram.sendMessage(
        chatId,
        res.ok ? `🧭 Auto-tick del coordinador: <b>${res.autoTick ? "ACTIVO" : "PAUSADO"}</b>.` : `⚠️ ${res.error}`,
        { parse_mode: "HTML" },
      );
      return { handled: true };
    }

    if (data.startsWith("coord:approve:") || data.startsWith("coord:reject:")) {
      const isApprove = data.startsWith("coord:approve:");
      const taskId = data.slice(isApprove ? 14 : 13);
      const res = await bridge.decideApproval(taskId, isApprove ? "approve" : "reject");
      await telegram.sendMessage(
        chatId,
        res.ok
          ? `${isApprove ? "✅ Aprobada" : "❌ Rechazada"} la acción <code>${escapeHtml(taskId)}</code>.`
          : `⚠️ Error procesando ${taskId}: ${res.error}`,
        { parse_mode: "HTML" },
      );
      return { handled: true };
    }

    return { handled: true };
  }

  async function handleMessage(msg) {
    const userId = Number(msg.from?.id);
    if (!config.allowedUserIds.has(userId)) {
      logger(`Acceso ignorado de usuario no autorizado: ${userId}`);
      return { handled: false, unauthorized: true };
    }

    const chatId = msg.chat?.id;
    const st = stateStore.update({ ownerChatId: chatId });
    const text = String(msg.text || "").trim();

    if (msg.voice || msg.audio) {
      await handleVoiceMessage(chatId, msg);
      return { handled: true };
    }

    if (Array.isArray(msg.photo) && msg.photo.length > 0) {
      await handlePhotoMessage(chatId, msg);
      return { handled: true };
    }

    const cmd = text.split(/\s+/)[0]?.toLowerCase() || "";
    if (cmd === "/start" || cmd === "/menu") {
      await telegram.sendMessage(chatId, buildMenuHeader(st), {
        parse_mode: "HTML",
        reply_markup: buildMainMenuKeyboard(st),
      });
      return { handled: true };
    }
    if (cmd === "/espacios") {
      await showSpacesPicker(chatId);
      return { handled: true };
    }
    if (/^\/usage(?:@[a-z0-9_]+)?$/.test(cmd)) {
      await showUsage(chatId);
      return { handled: true };
    }
    if (cmd === "/estado") {
      await showStatusAndQuota(chatId);
      return { handled: true };
    }
    if (cmd === "/foto") {
      await sendScreenshot(chatId);
      return { handled: true };
    }
    if (cmd === "/ver") {
      if (!st.activeTarget?.terminal) {
        await showSpacesPicker(chatId);
        return { handled: true };
      }
      const res = await bridge.readTerminal(st.activeTarget.terminal, 180);
      await sendAgentResponse(chatId, {
        header: `👁️ <b>Salida actual de ${escapeHtml(targetLabel(st.activeTarget))}:</b>`,
        rawTail: res.ok ? res.text : res.error,
        terminal: st.activeTarget.terminal,
        agent: st.activeTarget.agent,
      });
      return { handled: true };
    }
    if (cmd === "/voz") {
      const next = stateStore.update({ autoSendVoice: !st.autoSendVoice });
      await telegram.sendMessage(chatId, `🎙️ Auto-enviar audios: <b>${next.autoSendVoice ? "ON (directo)" : "OFF (con confirmación)"}</b>`, {
        parse_mode: "HTML",
      });
      return { handled: true };
    }
    if (cmd === "/avisos") {
      const next = stateStore.update({ alertsEnabled: !st.alertsEnabled });
      await telegram.sendMessage(chatId, `🔔 Avisos automáticos: <b>${next.alertsEnabled ? "ON" : "OFF"}</b>`, {
        parse_mode: "HTML",
      });
      return { handled: true };
    }
    if (cmd === "/manoslibres") {
      const next = stateStore.update({ autoVoiceReply: !st.autoVoiceReply });
      await telegram.sendMessage(chatId, `🔊 Manos libres (respuestas en audio): <b>${next.autoVoiceReply ? "ON" : "OFF"}</b>`, {
        parse_mode: "HTML",
      });
      return { handled: true };
    }
    if (cmd === "/freno") {
      await showBrakeMenu(chatId);
      return { handled: true };
    }
    if (cmd === "/ayuda") {
      await telegram.sendMessage(
        chatId,
        [
          "<b>Comandos rápidos:</b>",
          "/menu — Abre botones táctiles",
          "/espacios — Cambia de proyecto y agente",
          "/estado — Estado de agentes y cuotas de Codex y Gemini",
          "/usage — Cuotas del panel Usage de Herdr",
          "/ver — Lee la última salida del agente actual",
          "/foto — Captura actual de Herdr",
          "/voz — Alterna auto-envío de notas de voz",
          "/avisos — Alterna avisos automáticos",
          "/manoslibres — Alterna lectura en voz alta automática",
          "/freno — Interrumpe agente o pausa auto-tick",
        ].join("\n"),
        { parse_mode: "HTML" },
      );
      return { handled: true };
    }

    if (text) {
      await forwardPromptToActiveTarget(chatId, text);
    }
    return { handled: true };
  }

  async function pollAlertsOnce() {
    const st = stateStore.get();
    if (!st.alertsEnabled || !st.ownerChatId) return { checked: false };

    const ls = await bridge.listSpacesAndAgents();
    if (ls.ok) {
      const prev = st.lastAgentStates || {};
      const nextMap = {};

      for (const sp of ls.spaces) {
        for (const ag of sp.agents) {
          const old = prev[ag.address];
          if (inFlightTerminals.has(ag.address)) {
            if (old) nextMap[ag.address] = old;
            continue;
          }
          nextMap[ag.address] = {
            status: ag.status,
            turn: ag.turn,
            spaceId: sp.id,
            spaceName: sp.name,
            agent: ag.agent,
          };
          const newTurn = Number.isInteger(old?.turn) && ag.turn > old.turn;
          const stopped = ["done", "idle"].includes(ag.status) && (old?.status === "working" || newTurn);
          const needsAttention = ["error", "blocked"].includes(ag.status) && old?.status !== ag.status;
          if (!(stopped || needsAttention) || handledTurns.get(ag.address) === ag.turn) continue;

          const readRes = await bridge.readTerminal(ag.address, 180);
          await sendAgentResponse(st.ownerChatId, {
            header: `🔔 <b>${escapeHtml(sp.name)} · ${escapeHtml(ag.agent)}</b> terminó.`,
            completionNotice: true,
            rawTail: readRes.ok ? readRes.text : "",
            terminal: ag.address,
            agent: ag.agent,
            status: ag.status,
          });
          handledTurns.set(ag.address, ag.turn);
        }
      }
      stateStore.update({ lastAgentStates: nextMap });
    }

    const coord = await bridge.getCoordinatorInfo();
    if (coord?.available && Array.isArray(coord.awaitingApproval)) {
      const seen = new Set(stateStore.get().seenApprovalIds || []);
      for (const task of coord.awaitingApproval) {
        if (seen.has(task.id)) continue;
        seen.add(task.id);
        await telegram.sendMessage(
          st.ownerChatId,
          `⚠️ <b>Aprobación requerida</b> (<code>${escapeHtml(task.id)}</code>)\n${escapeHtml(task.title)}\nMotivo: ${escapeHtml(task.blockedReason)}`,
          {
            parse_mode: "HTML",
            reply_markup: {
              inline_keyboard: [
                [
                  { text: "✅ Aprobar", callback_data: `coord:approve:${task.id}` },
                  { text: "❌ Rechazar", callback_data: `coord:reject:${task.id}` },
                ],
              ],
            },
          },
        );
      }
      stateStore.update({ seenApprovalIds: [...seen] });
    }

    return { checked: true };
  }

  return {
    async handleUpdate(update) {
      if (update?.callback_query) return handleCallback(update.callback_query);
      if (update?.message) return handleMessage(update.message);
      return { handled: false };
    },
    pollAlertsOnce,
  };
}
