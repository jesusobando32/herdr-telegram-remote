import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createBotController } from "../src/bot-controller.mjs";
import { createStateStore } from "../src/state.mjs";

function makeHarness(tmpDir, overrides = {}) {
  const sentMessages = [];
  const editedMessages = [];
  const sentVoices = [];
  const sentPhotos = [];
  const callbackAnswers = [];

  const telegram = {
    async sendMessage(chatId, text, extra = {}) {
      const msg = { message_id: sentMessages.length + 10, chatId, text, extra };
      sentMessages.push(msg);
      return msg;
    },
    async editMessageText(chatId, messageId, text, extra = {}) {
      editedMessages.push({ chatId, messageId, text, extra });
      return { message_id: messageId };
    },
    async answerCallbackQuery(id, opts = {}) {
      callbackAnswers.push({ id, ...opts });
      return true;
    },
    async sendChatAction() {
      return true;
    },
    async sendVoice(chatId, voicePath, extra = {}) {
      sentVoices.push({ chatId, voicePath, extra });
      return { message_id: 900 };
    },
    async sendPhoto(chatId, photoPath, extra = {}) {
      sentPhotos.push({ chatId, photoPath, extra });
      return { message_id: 901 };
    },
    async downloadFile(fileId, destPath) {
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.writeFileSync(destPath, `mock-file-${fileId}`, "utf8");
      return destPath;
    },
  };

  const agentCalls = {
    sent: [],
    interrupted: [],
    approvals: [],
    toggles: 0,
  };

  let mockSpaces = [
    {
      id: "sp-dev",
      name: "Proyecto Desarrollo",
      folder: "C:\\demo\\proj",
      agents: [
        { address: "t1", agent: "antigravity", status: "done", turn: 10, spaceId: "sp-dev" },
        { address: "t2", agent: "codex", status: "idle", turn: 5, spaceId: "sp-dev" },
      ],
    },
  ];
  let mockCoord = { available: true, autoTick: true, awaitingApproval: [], tasksCount: 0 };

  const bridge = {
    async listSpacesAndAgents() {
      return { ok: true, spaces: mockSpaces };
    },
    async readTerminal(term, lines) {
      return { ok: true, text: `• Worked for 18s at 2:30 AM\n\nSalida reciente de ${term} (${lines} lineas)` };
    },
    async sendPromptToAgent(term, text) {
      agentCalls.sent.push({ term, text });
      return { ok: true, waited: true, tail: `Respuesta de ${term} a: ${text}` };
    },
    async interruptAgent(term) {
      agentCalls.interrupted.push(term);
      return { ok: true };
    },
    async captureHerdrScreenshot(outPath) {
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, "PNGDATA", "utf8");
      return { ok: true, path: outPath };
    },
    async getQuotaSummary() {
      return { ok: true, codex: { remainingPct: 63, weeklyRemainingPct: 91, planType: "plus" } };
    },
    async getCoordinatorInfo() {
      return mockCoord;
    },
    async decideApproval(taskId, action) {
      agentCalls.approvals.push({ taskId, action });
      return { ok: true };
    },
    async toggleAutoTick() {
      agentCalls.toggles += 1;
      mockCoord.autoTick = !mockCoord.autoTick;
      return { ok: true, autoTick: mockCoord.autoTick };
    },
    ...overrides.bridge,
  };

  const audio = {
    async transcribeVoice({ audioPath }) {
      return { ok: true, text: `audio transcrito desde ${path.basename(audioPath)}`, language: "es" };
    },
    async synthesizeVoice({ text, outputOggPath }) {
      fs.mkdirSync(path.dirname(outputOggPath), { recursive: true });
      fs.writeFileSync(outputOggPath, `OGG:${text}`, "utf8");
      return { ok: true, path: outputOggPath, engine: "edge" };
    },
    ...overrides.audio,
  };

  const stateStore = createStateStore(path.join(tmpDir, "remote-state.json"));
  const config = {
    allowedUserIds: new Set([111222]),
    dataDir: tmpDir,
    agentWaitTimeoutSec: 120,
    autoSendVoice: false,
    alertsEnabled: true,
    autoVoiceReply: false,
  };

  const controller = createBotController({ config, telegram, bridge, audio, stateStore });
  return {
    controller,
    stateStore,
    sentMessages,
    editedMessages,
    sentVoices,
    sentPhotos,
    callbackAnswers,
    agentCalls,
    setMockSpaces: (s) => { mockSpaces = s; },
    setMockCoord: (c) => { mockCoord = c; },
  };
}

test("blocks unauthorized Telegram users silently without triggering Herdr", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-tg-bot-"));
  try {
    const h = makeHarness(tmp);
    const res = await h.controller.handleUpdate({
      update_id: 1,
      message: { message_id: 1, from: { id: 999999 }, chat: { id: 999999 }, text: "/estado" },
    });
    assert.equal(res.unauthorized, true);
    assert.equal(h.sentMessages.length, 0);
    assert.equal(h.agentCalls.sent.length, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("notifies once when a turn starts and finishes between alert checks", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-tg-quick-turn-"));
  try {
    const h = makeHarness(tmp);
    const agent = { address: "t2", agent: "codex", status: "idle", turn: 12 };
    h.stateStore.update({ ownerChatId: 500 });
    h.setMockSpaces([{ id: "sp-dev", name: "Burdamix", agents: [agent] }]);
    await h.controller.pollAlertsOnce();
    assert.equal(h.sentMessages.length, 0);

    agent.turn += 1;
    await h.controller.pollAlertsOnce();
    await h.controller.pollAlertsOnce();

    assert.equal(h.sentMessages.length, 1);
    assert.match(h.sentMessages[0].text, /Codex|codex/);
    assert.match(h.sentMessages[0].text, /terminó/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("alerts when Codex or Antigravity needs attention after reaching quota", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-tg-attention-"));
  try {
    const h = makeHarness(tmp, {
      bridge: {
        async readTerminal(terminal) {
          return { ok: true, text: terminal === "t1"
            ? "⚠ Individual quota reached. Please upgrade your subscription to increase your limits."
            : "■ You’ve hit your usage limit. Upgrade to Pro." };
        },
      },
    });
    const agents = [
      { address: "t1", agent: "antigravity", status: "working", turn: 11 },
      { address: "t2", agent: "codex", status: "working", turn: 12 },
    ];
    h.stateStore.update({ ownerChatId: 500 });
    h.setMockSpaces([{ id: "sp-dev", name: "Burdamix", agents }]);
    await h.controller.pollAlertsOnce();

    agents[0].status = "error";
    agents[1].status = "idle";
    await h.controller.pollAlertsOnce();
    await h.controller.pollAlertsOnce();

    assert.equal(h.sentMessages.length, 2);
    for (const { text } of h.sentMessages) {
      assert.match(text, /Necesita tu atención/);
      assert.match(text, /cuota agotada/i);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("handles /usage locally while an agent is selected", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-tg-usage-"));
  try {
    const h = makeHarness(tmp, {
      bridge: {
        async getPanelUsage() {
          return {
            codex: { planType: "plus", primary: { remainingPct: 41, resetsAt: new Date(Date.now() + 179 * 60000 + 30000).toISOString() }, secondary: { remainingPct: 82, resetsAt: new Date(Date.now() + 130 * 3600000 - 30000).toISOString() } },
            agyGroups: [{
              name: "Claude & GPT",
              windows: { primary: { remainingPct: 0 }, secondary: { disabled: true } },
            }, {
              name: "Gemini Models",
              windows: { primary: { remainingPct: 56 }, secondary: { remainingPct: 1 } },
            }],
          };
        },
      },
    });
    const target = { terminal: "t1", agent: "antigravity", spaceName: "Proyecto Desarrollo" };
    h.stateStore.update({ activeTarget: target });
    await h.controller.handleUpdate({
      update_id: 1,
      message: { message_id: 1, from: { id: 111222 }, chat: { id: 500 }, text: "/usage" },
    });
    assert.match(h.sentMessages.at(-1).text, /Codex .*plus/);
    assert.match(h.sentMessages.at(-1).text, /<b>5 horas<\/b> <code>█{4}░{6}<\/code> <b>41%<\/b> restante\nReinicio en <b>3 h<\/b>/);
    assert.match(h.sentMessages.at(-1).text, /<b>82%<\/b> restante\nReinicio en <b>5 días y 10 h<\/b>/);
    assert.match(h.sentMessages.at(-1).text, /Claude &amp; GPT/);
    assert.match(h.sentMessages.at(-1).text, /<code>░{10}<\/code> <b>0%<\/b> restante/);
    assert.match(h.sentMessages.at(-1).text, /Deshabilitada/);
    assert.deepEqual(h.agentCalls.sent, []);
    assert.deepEqual(h.stateStore.get().activeTarget, target);
    await h.controller.handleUpdate({
      update_id: 2,
      callback_query: { id: "cb-status", from: { id: 111222 }, message: { chat: { id: 500 }, message_id: 10 }, data: "status" },
    });
    const status = h.editedMessages.at(-1).text;
    assert.match(status, /Codex<\/b>: 41% libre \(5 h\) .* 82% libre \(semana\)/);
    assert.match(status, /Antigravity · Gemini<\/b>: 56% libre \(5 h\) .* 1% libre \(semana\)/);
    assert.doesNotMatch(status, /Claude &amp; GPT|Reinicio en/);
    assert.match(status, /Proyecto Desarrollo/);

  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("inline target picker, direct text, voice safe mode vs auto-send, photo forwarding, brake, TTS reply, and NO Instant features", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-tg-bot-"));
  try {
    const h = makeHarness(tmp);

    // 1. /start menu excludes ChatGPT Instant entirely
    await h.controller.handleUpdate({
      update_id: 1,
      message: { message_id: 1, from: { id: 111222 }, chat: { id: 500 }, text: "/start" },
    });
    const startText = h.sentMessages[0].text;
    const startKb = JSON.stringify(h.sentMessages[0].extra.reply_markup || {});
    assert.equal(startText.toLowerCase().includes("instant"), false);
    assert.equal(startKb.toLowerCase().includes("instant"), false);

    // 2. Select space -> select Codex t2
    await h.controller.handleUpdate({
      update_id: 2,
      callback_query: { id: "cb1", from: { id: 111222 }, message: { chat: { id: 500 }, message_id: 10 }, data: "sp:sp-dev" },
    });
    await h.controller.handleUpdate({
      update_id: 3,
      callback_query: { id: "cb2", from: { id: 111222 }, message: { chat: { id: 500 }, message_id: 10 }, data: "ag:sp-dev:t2" },
    });
    assert.equal(h.stateStore.get().activeTarget.terminal, "t2");

    // 3. Direct text prompt -> dispatches to t2 and attaches [Escuchar] button
    await h.controller.handleUpdate({
      update_id: 4,
      message: { message_id: 2, from: { id: 111222 }, chat: { id: 500 }, text: "Revisa el backend" },
    });
    assert.deepEqual(h.agentCalls.sent[0], { term: "t2", text: "Revisa el backend" });
    const replyMsg = h.sentMessages.at(-1);
    const speakBtn = replyMsg.extra.reply_markup.inline_keyboard.flat().find((b) => b.callback_data.startsWith("speak:"));
    assert.ok(speakBtn);

    // 4. Press [Escuchar] -> sends OGG voice reply
    await h.controller.handleUpdate({
      update_id: 5,
      callback_query: { id: "cb3", from: { id: 111222 }, message: { chat: { id: 500 }, message_id: replyMsg.message_id }, data: speakBtn.callback_data },
    });
    assert.equal(h.sentVoices.length, 1);
    assert.ok(h.sentVoices[0].voicePath.endsWith(".ogg"));

    // 5. Voice note in SAFE mode (autoSendVoice=false) asks confirmation before sending
    await h.controller.handleUpdate({
      update_id: 6,
      message: { message_id: 3, from: { id: 111222 }, chat: { id: 500 }, voice: { file_id: "voice_abc", duration: 4 } },
    });
    assert.equal(h.agentCalls.sent.length, 1);
    const voicePromptMsg = h.sentMessages.at(-1);
    const sendBtn = voicePromptMsg.extra.reply_markup.inline_keyboard.flat().find((b) => b.callback_data.startsWith("voice:send:"));
    assert.ok(sendBtn);
    await h.controller.handleUpdate({
      update_id: 7,
      callback_query: { id: "cb4", from: { id: 111222 }, message: { chat: { id: 500 }, message_id: voicePromptMsg.message_id }, data: sendBtn.callback_data },
    });
    assert.equal(h.agentCalls.sent.length, 2);
    assert.match(h.agentCalls.sent[1].text, /audio transcrito/);

    // 6. Toggle Auto-audio ON -> next voice note dispatches directly
    await h.controller.handleUpdate({
      update_id: 8,
      callback_query: { id: "cb5", from: { id: 111222 }, message: { chat: { id: 500 }, message_id: 10 }, data: "toggle:voice" },
    });
    assert.equal(h.stateStore.get().autoSendVoice, true);
    await h.controller.handleUpdate({
      update_id: 9,
      message: { message_id: 4, from: { id: 111222 }, chat: { id: 500 }, voice: { file_id: "voice_auto", duration: 3 } },
    });
    assert.equal(h.agentCalls.sent.length, 3);

    // 7. Photo forwarded with local saved attachment path
    await h.controller.handleUpdate({
      update_id: 10,
      message: {
        message_id: 5,
        from: { id: 111222 },
        chat: { id: 500 },
        caption: "Mira este error de UI",
        photo: [{ file_id: "ph_small", width: 90 }, { file_id: "ph_big", width: 1280 }],
      },
    });
    assert.equal(h.agentCalls.sent.length, 4);
    assert.match(h.agentCalls.sent[3].text, /Mira este error de UI/);
    assert.match(h.agentCalls.sent[3].text, /attachments/);

    // 8. Emergency brake: interrupt t2 + toggle auto-tick
    await h.controller.handleUpdate({
      update_id: 11,
      callback_query: { id: "cb6", from: { id: 111222 }, message: { chat: { id: 500 }, message_id: 10 }, data: "brake:interrupt:t2" },
    });
    await h.controller.handleUpdate({
      update_id: 12,
      callback_query: { id: "cb7", from: { id: 111222 }, message: { chat: { id: 500 }, message_id: 10 }, data: "brake:autotick" },
    });
    assert.deepEqual(h.agentCalls.interrupted, ["t2"]);
    assert.equal(h.agentCalls.toggles, 1);

    // 9. Proactive alerts: working -> done, plus awaiting_approval buttons
    h.stateStore.update({ ownerChatId: 500 });
    h.setMockSpaces([
      {
        id: "sp-dev",
        name: "Proyecto Desarrollo",
        folder: "C:\\demo\\proj",
        agents: [{ address: "t1", agent: "antigravity", status: "working", turn: 11, spaceId: "sp-dev" }],
      },
    ]);
    await h.controller.pollAlertsOnce(); // baseline: t1 is working
    const beforeAlerts = h.sentMessages.length;

    h.setMockSpaces([
      {
        id: "sp-dev",
        name: "Proyecto Desarrollo",
        folder: "C:\\demo\\proj",
        agents: [{ address: "t1", agent: "antigravity", status: "done", turn: 12, spaceId: "sp-dev" }],
      },
    ]);
    h.setMockCoord({
      available: true,
      autoTick: false,
      awaitingApproval: [{ id: "t-push-1", title: "git push origin main", blockedReason: "Requiere confirmación", spaceId: "sp-dev" }],
      tasksCount: 1,
    });
    await h.controller.pollAlertsOnce();
    const alertMsgs = h.sentMessages.slice(beforeAlerts);
    assert.equal(alertMsgs.length, 2);
    assert.equal(alertMsgs[0].text, "🔔 <b>Proyecto Desarrollo · antigravity</b> terminó.\n\nSalida reciente de t1 (180 lineas)");
    const completionButtons = alertMsgs[0].extra.reply_markup.inline_keyboard.flat();
    assert.deepEqual(completionButtons.map((button) => button.callback_data.split(":")[0]), [
      "more", "speak", "menu",
    ]);
    await h.controller.handleUpdate({
      update_id: 14,
      callback_query: { id: "cb-more", from: { id: 111222 }, message: { chat: { id: 500 }, message_id: alertMsgs[0].message_id }, data: completionButtons[0].callback_data },
    });
    assert.equal(h.sentMessages.length, beforeAlerts + 3);
    assert.match(h.sentMessages.at(-1).text, /Salida reciente de t1/);
    assert.match(alertMsgs[1].text, /t-push-1/);
    const approveBtn = alertMsgs[1].extra.reply_markup.inline_keyboard.flat().find((b) => b.callback_data === "coord:approve:t-push-1");
    assert.ok(approveBtn);
    await h.controller.handleUpdate({
      update_id: 13,
      callback_query: { id: "cb8", from: { id: 111222 }, message: { chat: { id: 500 }, message_id: alertMsgs[1].message_id }, data: "coord:approve:t-push-1" },
    });
    assert.deepEqual(h.agentCalls.approvals, [{ taskId: "t-push-1", action: "approve" }]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("deduplicates direct reply vs proactive alert for the same turn and speaks only clean latest reply", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-tg-dedup-"));
  const spokenTexts = [];
  const rawScreen = [
    "────────────────────────────────────────────────────────────",
    "> Turno viejo de hace horas",
    "",
    "  Texto antiguo del historial.",
    "────────────────────────────────────────────────────────────",
    "> Hola",
    "",
    "○ Thought for 1.2s",
    "",
    "  ¡Hola, Jesús! ¿En qué trabajamos?",
    "",
    "────────────────────────────────────────────────────────────",
    ">",
    "────────────────────────────────────────────────────────────",
    "? for shortcuts                auto · Orchestrator · Gemini 4 Neon · high",
  ].join("\n");

  try {
    let releaseWait;
    const waitGate = new Promise((r) => {
      releaseWait = r;
    });

    const h = makeHarness(tmp, {
      bridge: {
        async sendPromptToAgent(_term, _text) {
          // Simulate agent working while pollAlertsOnce ticks in parallel
          h.setMockSpaces([
            {
              id: "sp-dev",
              name: "Proyecto Desarrollo",
              folder: "C:\\demo\\proj",
              agents: [{ address: "t1", agent: "antigravity", status: "working", turn: 95, spaceId: "sp-dev" }],
            },
          ]);
          await waitGate;
          h.setMockSpaces([
            {
              id: "sp-dev",
              name: "Proyecto Desarrollo",
              folder: "C:\\demo\\proj",
              agents: [{ address: "t1", agent: "antigravity", status: "done", turn: 96, spaceId: "sp-dev" }],
            },
          ]);
          return {
            ok: true,
            waited: true,
            waitOk: true,
            tail: rawScreen,
            finalTurn: 96,
            finalStatus: "done",
            agent: "antigravity",
          };
        },
        async readTerminal() {
          return { ok: true, text: rawScreen };
        },
      },
      audio: {
        async synthesizeVoice({ text, outputOggPath }) {
          spokenTexts.push(text);
          fs.mkdirSync(path.dirname(outputOggPath), { recursive: true });
          fs.writeFileSync(outputOggPath, "OGG", "utf8");
          return { ok: true, path: outputOggPath, engine: "edge" };
        },
      },
    });

    h.stateStore.update({
      ownerChatId: 500,
      activeTarget: { spaceId: "sp-dev", spaceName: "Proyecto Desarrollo", terminal: "t1", agent: "antigravity" },
      lastAgentStates: { t1: { status: "done", turn: 95, spaceId: "sp-dev", spaceName: "Proyecto Desarrollo", agent: "antigravity" } },
    });

    const sendPromise = h.controller.handleUpdate({
      update_id: 20,
      message: { message_id: 20, from: { id: 111222 }, chat: { id: 500 }, text: "Hola" },
    });
    await new Promise((r) => setTimeout(r, 15));
    // Parallel alert tick during execution must not disrupt or duplicate
    await h.controller.pollAlertsOnce();
    releaseWait();
    await sendPromise;

    const afterDirectCount = h.sentMessages.length;
    // Alert tick right after turn 96 finishes must NOT send a duplicate "terminó" message
    await h.controller.pollAlertsOnce();
    assert.equal(h.sentMessages.length, afterDirectCount);

    const directReply = h.sentMessages.at(-1);
    assert.match(directReply.text, /¡Hola, Jesús! ¿En qué trabajamos\?/);
    assert.equal(directReply.text.includes("Texto antiguo"), false);
    assert.equal(directReply.text.includes("for shortcuts"), false);
    assert.equal(directReply.text.includes("Gemini 4"), false);

    // Clicking [🔊 Escuchar] must synthesize only the clean reply
    const speakBtn = directReply.extra.reply_markup.inline_keyboard.flat().find((b) => b.callback_data.startsWith("speak:"));
    await h.controller.handleUpdate({
      update_id: 21,
      callback_query: { id: "cb-spk", from: { id: 111222 }, message: { chat: { id: 500 }, message_id: directReply.message_id }, data: speakBtn.callback_data },
    });
    assert.equal(spokenTexts.length, 1);
    assert.equal(spokenTexts[0], "¡Hola, Jesús! ¿En qué trabajamos?");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
