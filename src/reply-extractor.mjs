import { redactSecrets } from "./redactor.mjs";

const THOUGHT_START_RE = /^[○▸]\s+Thought\s+for\b/i;
const TOOL_START_RE = /^●\s+(?:Used|Ran|Explored|Edited|Checked|Created|Deleted|Read|Wrote|Searched|Listed|Updated|Scheduled)\b/;
const CLAUDE_TOOL_RE = /^⏺\s+(?:Bash|Read|Edit|Write|MultiEdit|Glob|Grep|LS|Task|Agent|WebFetch|WebSearch|NotebookEdit|TodoWrite|Update)\s*\(/i;
const DIVIDER_RE = /^─{10,}\s*$/;
const BULLET_OR_STRUCT_RE = /^(?:[•*\-│#>```]|\d+[.)]\s)/;

function trimBottomChrome(lines) {
  let end = lines.length;
  const searchStart = Math.max(0, end - 45);

  // Trim Codex and Claude Code bottom status bars
  for (let i = searchStart; i < end; i++) {
    const t = lines[i].trim();
    if (
      /^›\s+Ask Codex to do anything\b/i.test(t) ||
      /^←\s*for agents\b/i.test(t) ||
      /^GPT-[\w.-]+.*·/i.test(t) ||
      /\(shift\+tab to cycle\)/i.test(t) ||
      /^(?:⏵⏵\s*)?(?:accept edits|bypass permissions|plan mode)\s+on\b/i.test(t)
    ) {
      end = i;
      break;
    }
  }

  // Trim trailing Codex timer / shortcut / empty lines
  while (end > 0) {
    const t = lines[end - 1].trim();
    if (!t || /^\?\s*for shortcuts\b/i.test(t) || /^esc to interrupt\b/i.test(t)) {
      end -= 1;
      continue;
    }
    break;
  }

  // Trim Antigravity / Claude Code input box: ──── \n >|❯ \n ────
  for (let i = Math.max(0, end - 12); i < end; i++) {
    if (DIVIDER_RE.test(lines[i].trim())) {
      const next = lines[i + 1]?.trim() ?? "";
      const after = lines[i + 2]?.trim() ?? "";
      const isPromptBox =
        next === ">" ||
        next === "❯" ||
        /^❯\s+Try\s+"/i.test(next);
      if (isPromptBox && (DIVIDER_RE.test(after) || i + 2 >= end)) {
        end = i;
        break;
      }
    }
  }

  while (end > 0 && (!lines[end - 1].trim() || DIVIDER_RE.test(lines[end - 1].trim()))) {
    end -= 1;
  }
  return lines.slice(0, end);
}

function findLastUserTurnIndex(lines) {
  for (let i = lines.length - 1; i >= 0; i--) {
    const trimmed = lines[i].trimEnd();
    if (/^>\s+\S/.test(trimmed) || /^›\s+\S/.test(trimmed) || /^❯\s+\S/.test(trimmed)) {
      if (/^›\s+Ask Codex to do anything\b/i.test(trimmed)) continue;
      if (/^❯\s+Try\s+"/i.test(trimmed)) continue;
      return i;
    }
  }
  return -1;
}

function stripTopCodexBanner(lines) {
  let start = 0;
  while (start < lines.length && !lines[start].trim()) start++;
  if (start < lines.length && /^>_\s+OpenAI Codex\b/i.test(lines[start].trim())) {
    start += 1;
    while (start < lines.length && (lines[start].trim().startsWith("~") || /^[A-Za-z]:\\/.test(lines[start].trim()))) {
      start += 1;
    }
  }
  return lines.slice(start);
}

function stripTraces(lines) {
  const out = [];
  let inTraceBlock = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (THOUGHT_START_RE.test(trimmed) || TOOL_START_RE.test(trimmed) || CLAUDE_TOOL_RE.test(trimmed)) {
      inTraceBlock = true;
      continue;
    }
    if (/^⎿/.test(trimmed)) {
      continue;
    }
    if (inTraceBlock) {
      if (!trimmed) {
        inTraceBlock = false;
        continue;
      }
      // If a non-tool Claude message starts right after a trace, keep it
      if (/^⏺\s+/.test(trimmed)) {
        inTraceBlock = false;
      } else {
        continue;
      }
    }
    out.push(lines[i]);
  }
  return out;
}

function reflowParagraphs(lines) {
  const dedented = lines.map((l) => l.replace(/^ {1,2}/, "").replace(/^⏺\s+/, "").trimEnd());
  const nonBlank = dedented.filter((l) => l.trim().length > 0);
  if (nonBlank.length === 1 && /^•\s+/.test(nonBlank[0])) {
    return nonBlank[0].replace(/^•\s+/, "").trim();
  }

  const out = [];
  for (const line of dedented) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (out.length > 0 && out[out.length - 1] !== "") out.push("");
      continue;
    }
    const prev = out.length > 0 ? out[out.length - 1] : "";
    const canJoin =
      prev &&
      prev !== "" &&
      !BULLET_OR_STRUCT_RE.test(trimmed) &&
      !BULLET_OR_STRUCT_RE.test(prev.trim()) &&
      !/[.!?:;…]$/.test(prev.trim());

    if (canJoin) {
      out[out.length - 1] = `${prev.trimEnd()} ${trimmed}`;
    } else {
      out.push(trimmed);
    }
  }

  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Extracts only the latest assistant reply from a raw terminal screen dump,
 * stripping previous turns, thought/tool traces, prompts, and TUI chrome.
 */
export function extractLatestAgentReply(rawScreen, { agent = null } = {}) {
  const clean = redactSecrets(rawScreen)
    .split("\n")
    .filter((line) => !/^(?:[•●◦✻✦*\-]\s*)?Worked for\s+\d/i.test(line.trim()))
    .join("\n");
  if (!clean.trim()) return "";

  let lines = trimBottomChrome(clean.split("\n"));
  if (lines.length === 0) return "";

  const turnIdx = findLastUserTurnIndex(lines);
  if (turnIdx >= 0) {
    let i = turnIdx + 1;
    // Skip wrapped continuation lines of the user's prompt until blank line or assistant marker
    while (i < lines.length) {
      const t = lines[i].trim();
      if (!t || /^[○▸●•⏺]/.test(t) || DIVIDER_RE.test(t)) break;
      i += 1;
    }
    while (i < lines.length && (!lines[i].trim() || DIVIDER_RE.test(lines[i].trim()))) {
      i += 1;
    }
    lines = lines.slice(i);
  } else if (agent === "codex" || lines.some((l) => /^>_\s+OpenAI Codex\b/i.test(l.trim()))) {
    lines = stripTopCodexBanner(lines);
  }

  lines = stripTraces(lines);
  const prose = reflowParagraphs(lines);
  return prose || clean.trim();
}
