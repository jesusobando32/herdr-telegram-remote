import * as fs from "node:fs";
import * as path from "node:path";

export function createTelegramClient(token, { fetchFn = fetch } = {}) {
  const baseUrl = `https://api.telegram.org/bot${token}`;
  const fileBaseUrl = `https://api.telegram.org/file/bot${token}`;

  async function callApi(method, payload = null, { timeoutMs = 45000 } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const opts = {
        method: payload ? "POST" : "GET",
        signal: controller.signal,
      };
      if (payload instanceof FormData) {
        opts.body = payload;
      } else if (payload) {
        opts.headers = { "content-type": "application/json" };
        opts.body = JSON.stringify(payload);
      }
      const res = await fetchFn(`${baseUrl}/${method}`, opts);
      const data = await res.json();
      if (!data.ok) {
        throw new Error(`Telegram ${method} error (${data.error_code ?? res.status}): ${data.description || "unknown"}`);
      }
      return data.result;
    } finally {
      clearTimeout(timer);
    }
  }

  async function sendMediaFile(method, fieldName, chatId, filePath, extra = {}) {
    const form = new FormData();
    form.set("chat_id", String(chatId));
    for (const [k, v] of Object.entries(extra)) {
      if (v === undefined || v === null) continue;
      form.set(k, typeof v === "object" ? JSON.stringify(v) : String(v));
    }
    const bytes = fs.readFileSync(filePath);
    const mime = fieldName === "voice" ? "audio/ogg" : "image/png";
    form.set(fieldName, new Blob([bytes], { type: mime }), path.basename(filePath));
    return callApi(method, form, { timeoutMs: 60000 });
  }

  return {
    getMe: () => callApi("getMe"),
    getUpdates: (offset = 0, timeoutSec = 25) =>
      callApi(
        "getUpdates",
        { offset, timeout: timeoutSec, allowed_updates: ["message", "callback_query"] },
        { timeoutMs: (timeoutSec + 15) * 1000 },
      ),
    sendMessage: (chatId, text, extra = {}) =>
      callApi("sendMessage", { chat_id: chatId, text, ...extra }),
    editMessageText: (chatId, messageId, text, extra = {}) =>
      callApi("editMessageText", { chat_id: chatId, message_id: messageId, text, ...extra }),
    answerCallbackQuery: (callbackQueryId, extra = {}) =>
      callApi("answerCallbackQuery", { callback_query_id: callbackQueryId, ...extra }),
    sendChatAction: (chatId, action = "typing") =>
      callApi("sendChatAction", { chat_id: chatId, action }).catch(() => false),
    sendPhoto: (chatId, photoPath, extra = {}) =>
      sendMediaFile("sendPhoto", "photo", chatId, photoPath, extra),
    sendVoice: (chatId, voicePath, extra = {}) =>
      sendMediaFile("sendVoice", "voice", chatId, voicePath, extra),
    async downloadFile(fileId, destPath) {
      const info = await callApi("getFile", { file_id: fileId });
      if (!info?.file_path) throw new Error("Telegram no devolvió file_path.");
      const res = await fetchFn(`${fileBaseUrl}/${info.file_path}`);
      if (!res.ok) throw new Error(`Error descargando archivo de Telegram (${res.status}).`);
      const buf = Buffer.from(await res.arrayBuffer());
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.writeFileSync(destPath, buf);
      return destPath;
    },
  };
}
