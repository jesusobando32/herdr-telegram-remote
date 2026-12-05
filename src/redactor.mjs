const ANSI_RE = /\u001B\[[0-?]*[ -/]*[@-~]|\u001B\][^\u0007]*(?:\u0007|\u001B\\)/g;

const SECRET_RULES = [
  { re: /\b\d{6,12}:[A-Za-z0-9_-]{25,}\b/g, mask: "[REDACTED:TELEGRAM_TOKEN]" },
  { re: /\bBearer\s+[A-Za-z0-9._-]{12,}/gi, mask: "Bearer [REDACTED]" },
  { re: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{16,}\b/g, mask: "[REDACTED:API_KEY]" },
  { re: /\bgh[pousr]_[A-Za-z0-9]{16,}\b/g, mask: "[REDACTED:GH_TOKEN]" },
  { re: /\bxox[abp]-[A-Za-z0-9-]{12,}\b/g, mask: "[REDACTED:SLACK_TOKEN]" },
  { re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}\b/g, mask: "[REDACTED:JWT]" },
  { re: /\b((?:postgres|postgresql|mysql|mongodb|redis|amqp|mssql)(?:\+\w+)?:\/\/[^:\s/]+:)([^@\s]+)(@)/gi, mask: "$1[REDACTED]$3" },
  { re: /(\b[A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASS|KEY|AUTH|COOKIE|PRIVATE)[A-Z0-9_]*\s*[=:]\s*)(["']?)([^\s"'\r\n]{6,})\2/gi, mask: "$1$2[REDACTED]$2" },
];

export function stripAnsi(text) {
  return String(text ?? "").replace(ANSI_RE, "").replace(/\r\n/g, "\n");
}

export function redactSecrets(text) {
  let out = stripAnsi(text);
  for (const { re, mask } of SECRET_RULES) {
    out = out.replace(re, mask);
  }
  return out;
}

export function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function splitTelegramMessage(text, maxLen = 3800) {
  const input = String(text ?? "");
  if (!input) return [""];
  if (input.length <= maxLen) return [input];

  const chunks = [];
  let remaining = input;
  while (remaining.length > maxLen) {
    let idx = remaining.lastIndexOf("\n", maxLen);
    if (idx < Math.floor(maxLen * 0.4)) {
      idx = remaining.lastIndexOf(" ", maxLen);
    }
    if (idx <= 0) idx = maxLen;
    chunks.push(remaining.slice(0, idx).trimEnd());
    remaining = remaining.slice(idx).trimStart();
  }
  if (remaining.length > 0) chunks.push(remaining);
  return chunks;
}
