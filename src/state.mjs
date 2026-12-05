import * as fs from "node:fs";
import * as path from "node:path";

function defaultState(defaults = {}) {
  return {
    offset: 0,
    ownerChatId: null,
    activeTarget: null, // { spaceId, spaceName, terminal, agent }
    autoSendVoice: Boolean(defaults.autoSendVoice ?? false),
    alertsEnabled: defaults.alertsEnabled !== false,
    autoVoiceReply: Boolean(defaults.autoVoiceReply ?? false),
    lastAgentStates: {}, // { [terminal]: { status, turn, spaceId, spaceName, agent } }
    seenApprovalIds: [],
  };
}

export function createStateStore(filePath, defaults = {}) {
  let state = defaultState(defaults);

  if (fs.existsSync(filePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
      if (parsed && typeof parsed === "object") {
        state = {
          ...state,
          ...parsed,
          lastAgentStates: parsed.lastAgentStates && typeof parsed.lastAgentStates === "object" ? parsed.lastAgentStates : {},
          seenApprovalIds: Array.isArray(parsed.seenApprovalIds) ? parsed.seenApprovalIds : [],
        };
      }
    } catch {}
  }

  function persist() {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
    fs.renameSync(tmp, filePath);
  }

  return {
    get() {
      return state;
    },
    update(patch) {
      state = typeof patch === "function" ? patch(state) : { ...state, ...patch };
      if (Array.isArray(state.seenApprovalIds) && state.seenApprovalIds.length > 200) {
        state.seenApprovalIds = state.seenApprovalIds.slice(-200);
      }
      persist();
      return state;
    },
  };
}
