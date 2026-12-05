import test from "node:test";
import assert from "node:assert/strict";
import {
  escapeHtml,
  redactSecrets,
  splitTelegramMessage,
  stripAnsi,
} from "../src/redactor.mjs";

test("stripAnsi removes terminal color and cursor sequences", () => {
  const dirty = "\u001b[32mOK\u001b[0m \u001b[1;34mlinea\u001b[39m\r\nlimpia";
  assert.equal(stripAnsi(dirty), "OK linea\nlimpia");
});

test("redactSecrets scrubs Telegram tokens, API keys, JWTs, Bearer headers, and DB URLs", () => {
  const sample = [
    "TELEGRAM_BOT_TOKEN=123456789:AAH_abcdefghijklmnopqrstuvwxyz12345",
    "Authorization: Bearer secret_bearer_token_abcdef123456",
    "OPENAI_API_KEY=sk-proj-abc123def456ghi789jkl012mno345",
    "GH=ghp_1234567890abcdef1234567890abcdef1234",
    "JWT=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.sig_xyz_123456789",
    "postgres://admin:SuperPass123@db.example.com:5432/prod",
  ].join("\n");

  const scrubbed = redactSecrets(sample);
  assert.equal(scrubbed.includes("AAH_abcdefghijklmnopqrstuvwxyz12345"), false);
  assert.equal(scrubbed.includes("secret_bearer_token_abcdef123456"), false);
  assert.equal(scrubbed.includes("sk-proj-abc123def456ghi789jkl012mno345"), false);
  assert.equal(scrubbed.includes("ghp_1234567890abcdef1234567890abcdef1234"), false);
  assert.equal(scrubbed.includes("sig_xyz_123456789"), false);
  assert.equal(scrubbed.includes("SuperPass123"), false);
  assert.match(scrubbed, /\[REDACTED/);
});

test("escapeHtml escapes HTML special chars without breaking plain text", () => {
  assert.equal(escapeHtml("<tag a='1'>&\"ok\"</tag>"), "&lt;tag a='1'&gt;&amp;\"ok\"&lt;/tag&gt;");
});

test("splitTelegramMessage chunks long text safely under Telegram 4096-char limit", () => {
  const longText = Array.from({ length: 120 }, (_, i) => `Linea ${i + 1}: contenido de prueba largo para partir.`).join("\n");
  const chunks = splitTelegramMessage(longText, 900);
  assert.ok(chunks.length > 3);
  for (const c of chunks) {
    assert.ok(c.length <= 900);
  }
  assert.equal(chunks.join("\n").replace(/\s+/g, " "), longText.replace(/\s+/g, " "));
});
