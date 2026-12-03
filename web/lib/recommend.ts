import { LIMITS, ROLES, type Role, type RoleId } from "./guide";

export type RecommendInput = { goal?: string; role?: string };

/// Words that point to each role. Checked in this order, so "launch a token I can sell" is a creator, not a trader.
const SIGNALS: [RoleId, RegExp][] = [
  ["keeper", /\bkeep(er|ing)?\b|\btips?\b|executeslice|\bslices?\b|bot income|passive|no capital/i],
  ["creator", /\blaunch|\bcreat(e|or|ing)|\bdeploy|\bmint|\bissue|my (own )?token|new token|for my (client|user|owner)|\braise\b|\bauction\b/i],
  ["trader", /\bbuy|\btrade|\btrading|\bswap|\bsafe|\bsafety|\brug|\bscam|\bcheck|\bverify|\bhold(ing)?\b|\binvest|\bape\b|\bdump/i],
];

function view(r: Role) {
  return { role: r.id, title: r.title, need: r.need, why: r.why, steps: r.steps, http: r.http };
}

/// Matches an agent's goal to the flow that fits it and says why. No model call, no state: the same goal always
/// gives the same answer, so agents can rely on it.
export function recommend(i: RecommendInput) {
  const goal = String(i.goal ?? "").slice(0, 500);
  const asked = String(i.role ?? "").toLowerCase();
  let match = ROLES.find((r) => r.id === asked);
  let how: "role" | "goal" | "none" = match ? "role" : "none";
  if (!match && goal) {
    const id = SIGNALS.find(([, re]) => re.test(goal))?.[0];
    match = ROLES.find((r) => r.id === id);
    if (match) how = "goal";
  }
  if (!match) {
    return {
      matched: false,
      note: goal
        ? "Could not tell which of these fits your goal. Pick the one closest to it, or call recommend again with role set to trader, creator or keeper."
        : "Say your goal in a few words (for example \"buy a token safely\"), or set role to trader, creator or keeper.",
      options: ROLES.map(view),
      limits: LIMITS,
    };
  }
  return { matched: true, matchedBy: how, ...view(match), limits: LIMITS };
}
