import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  createHerdrBridge,
  isDismissibleCodexOverlay,
  normalizeSingleLineMessage,
} from "../src/herdr-bridge.mjs";

test("normalizeSingleLineMessage collapses multiline input and isDismissibleCodexOverlay detects Codex modals", () => {
  assert.equal(
    normalizeSingleLineMessage("  Hola\n  revisa tests  \r\n sin tocar git "),
    "Hola | revisa tests | sin tocar git",
  );
  assert.equal(isDismissibleCodexOverlay("tab/1–6 report · z dashboard\n←/→ day · esc back"), true);
  assert.equal(isDismissibleCodexOverlay("Working on code\nesc to interrupt"), false);
});

test("sendPromptToAgent strips HC env vars, dismisses Codex overlay, handles 'done' tabs, confirms enter, and waits+reads redacted tail", async () => {
  const calls = [];
  const envs = [];
  const stateByTerm = {
    t2: {
      address: "t2",
      turn: 16,
      labels: { "herdr.space": "sp-dev" },
      status: { app: "codex", state: "done" },
    },
  };
  let screen = "←/→ day · esc back\ntab/1–6 report · z dashboard";

  const execFn = async (bin, args, opts = {}) => {
    calls.push([bin, ...args]);
    envs.push(opts.env || {});
    const cmd = args[0];
    if (cmd === "get") {
      return { ok: true, code: 0, stdout: "", stderr: "", data: stateByTerm[args[1]] };
    }
    if (cmd === "read") {
      return { ok: true, code: 0, stdout: "", stderr: "", data: { text: screen, complete: true } };
    }
    if (cmd === "keys") {
      return { ok: true, code: 0, stdout: "{}", stderr: "", data: {} };
    }
    if (cmd === "send") {
      if (args.includes("--if")) {
        return { ok: false, code: 1, stdout: "", stderr: "terminal status is done, not idle", data: null };
      }
      // First return unchanged turn=16 so confirmDelay checks keys enter, then simulate completion
      return { ok: true, code: 0, stdout: "", stderr: "", data: { started: true, turn: 16 } };
    }
    if (cmd === "wait") {
      screen = "\u001b[32mListo desde Codex\u001b[0m\nTOKEN=123456789:AAH_supersecret_token_value_12345";
      return { ok: true, code: 0, stdout: "", stderr: "", data: { ended: true, status: "idle", turn: 17 } };
    }
    return { ok: false, code: 1, stdout: "", stderr: `unexpected ${cmd}`, data: null };
  };

  process.env.HC_TERMINAL_ID = "t6";
  process.env.HC_SCOPE = "scope-test";
  try {
    const bridge = createHerdrBridge({ execFn, confirmDelayMs: 5 });
    const res = await bridge.sendPromptToAgent("t2", "Hola\nrevisa algo", { wait: true, timeoutSec: 60 });

    assert.equal(res.ok, true);
    assert.equal(res.waited, true);
    assert.ok(res.tail.includes("Listo desde Codex"));
    assert.equal(res.tail.includes("AAH_supersecret_token_value_12345"), false);

    // Must strip HC_TERMINAL_ID and HC_SCOPE so hc send doesn't tag <hc from="...">
    for (const env of envs) {
      assert.equal(env.HC_TERMINAL_ID, undefined);
      assert.equal(env.HC_SCOPE, undefined);
    }

    assert.equal(calls.some((c) => c[0] === "hc" && c[1] === "keys" && c[2] === "t2" && c[3] === "esc"), true);
    assert.equal(calls.some((c) => c[0] === "hc" && c[1] === "keys" && c[2] === "t2" && c[3] === "enter"), true);
    const directSend = calls.find((c) => c[0] === "hc" && c[1] === "send" && !c.includes("--if"));
    assert.equal(directSend[3], "Hola | revisa algo");
  } finally {
    delete process.env.HC_TERMINAL_ID;
    delete process.env.HC_SCOPE;
  }
});

test("interruptAgent sends ctrl+c and reads Codex rollout and Antigravity CLI quotas without the Herdr panel", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-tg-quota-"));
  try {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const dayDir = path.join(tmpDir, "2026", "12", "04");
    fs.mkdirSync(dayDir, { recursive: true });
    const rolloutFile = path.join(dayDir, "rollout-2026-12-04T22-00-00-test.jsonl");
    fs.writeFileSync(
      rolloutFile,
      [
        JSON.stringify({ type: "session_meta", payload: { id: "s1" } }),
        JSON.stringify({
          type: "event_msg",
          payload: {
            type: "token_count",
            rate_limits: {
              limit_id: "codex",
              plan_type: "plus",
              primary: { used_percent: 37, window_minutes: 300, resets_at: nowSeconds + 5 * 60 * 60 },
              secondary: { used_percent: 9, window_minutes: 10080, resets_at: nowSeconds + 7 * 24 * 60 * 60 },
            },
          },
        }),
      ].join("\n"),
      "utf8",
    );

    const calls = [];
    const execFn = async (bin, args) => {
      calls.push([bin, ...args]);
      if (bin === "agy") {
        return { ok: true, stdout: JSON.stringify({
          status: "SUCCESS",
          response: "Gemini Models\tFive Hour Limit Remaining\t56%\nGemini Models\tWeekly Limit Remaining\t1%",
        }) };
      }
      return { ok: true, code: 0, stdout: "{}", stderr: "", data: {} };
    };
    const bridge = createHerdrBridge({ execFn, codexSessionsDir: tmpDir });

    const brk = await bridge.interruptAgent("t2");
    assert.equal(brk.ok, true);
    assert.deepEqual(calls[0], ["hc", "keys", "t2", "ctrl+c"]);

    const quota = await bridge.getUsageSummary();
    assert.deepEqual(calls[1], ["agy", "usage", "--json"]);
    assert.equal(quota.codex.primary.remainingPct, 63);
    assert.equal(quota.codex.secondary.remainingPct, 91);
    assert.equal(quota.codex.planType, "plus");
    assert.equal(quota.agyGroups[0].name, "Gemini Models");
    assert.equal(quota.agyGroups[0].windows.primary.remainingPct, 56);
    assert.equal(quota.agyGroups[0].windows.secondary.remainingPct, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("listSpacesAndAgents detects claude-code/claude.exe and active non-shell agents while ignoring plain shells", async () => {
  const execFn = async (bin, args) => {
    if (bin === "hc" && args[0] === "ls") {
      return {
        ok: true,
        code: 0,
        stdout: "",
        stderr: "",
        data: {
          terminals: [
            { address: "t1", agent: "claude.exe", state: "live", status: "idle", turn: 4, where: "MiApp / 1" },
            { address: "t2", agent: "opencode.exe", state: "live", status: "working", turn: 2, where: "MiApp / 2" },
            { address: "t3", agent: "powershell.exe", state: "live", turn: 1, where: "MiApp / 3" },
          ],
        },
      };
    }
    if (bin === "hc" && args[0] === "get") {
      return {
        ok: true,
        code: 0,
        stdout: "",
        stderr: "",
        data: { address: args[1], labels: { "herdr.space": "sp-app" } },
      };
    }
    if (bin === "herdr-app") {
      return {
        ok: true,
        code: 0,
        stdout: "",
        stderr: "",
        data: { spaces: [{ id: "sp-app", name: "MiApp", folder: "C:\\MiApp", active: true }] },
      };
    }
    return { ok: false, code: 1, stdout: "", stderr: "unexpected", data: null };
  };

  const bridge = createHerdrBridge({ execFn, confirmDelayMs: 5 });
  const res = await bridge.listSpacesAndAgents();
  assert.equal(res.ok, true);
  assert.equal(res.spaces.length, 1);
  assert.deepEqual(
    res.spaces[0].agents.map((a) => ({ address: a.address, agent: a.agent })),
    [
      { address: "t1", agent: "claude" },
      { address: "t2", agent: "opencode" },
    ],
  );
});
