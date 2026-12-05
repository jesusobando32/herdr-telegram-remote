const limits = {
  "Five Hour Limit Remaining": "primary",
  "Weekly Limit Remaining": "secondary",
};

export function parseAntigravityUsage(stdout) {
  const { status, response } = JSON.parse(stdout);
  if (status !== "SUCCESS" || typeof response !== "string") {
    throw new Error("Antigravity did not return quota data");
  }

  const groups = new Map();
  for (const line of response.split(/\r?\n/)) {
    const [name, label, value, reset] = line.split("\t").map(field => field.trim());
    if (!name || !Object.hasOwn(limits, label)) continue;

    const disabled = value?.toLowerCase() === "disabled";
    const remainingPct = /^\d+(?:\.\d+)?%$/.test(value) ? Number(value.slice(0, -1)) : null;
    if (!disabled && (remainingPct === null || remainingPct > 100)) continue;

    if (!groups.has(name)) groups.set(name, { name, windows: {} });
    groups.get(name).windows[limits[label]] = {
      disabled,
      remainingPct,
      resetsAt: Number.isFinite(Date.parse(reset)) ? reset : null,
    };
  }
  if (!groups.size) throw new Error("No recognized Antigravity quota rows");
  return [...groups.values()];
}
