import { LIMITS, ROLES, type Role, type RoleId } from "./guide";

export type RecommendInput = { goal?: string; role?: string };

/// Words that point to each role. A goal that matches more than one role gets the candidates back instead of a guess.
/// Creator words are phrases ("launch a token"), not single words, because traders talk about "the creator" and
/// "a newly launched token" too.
const SIGNALS: [RoleId, RegExp][] = [
  ["keeper", /\bkeep(er|ing)\b|\btips?\b|executeslice|\bslices?\b|bot income|no capital/i],
  ["creator", /\b(launch|deploy|mint|issue|create|start)(ing)? (a |an |my |our |the |new |own )*(token|coin|memecoin)|\blaunch(ing)? for\b|\bfor my (client|user|owner|human|person)\b|\bmy (own )?(token|coin)\b|\braise (money|funds|eth)\b/i],
  ["trader", /\bbuy|\bbid|\btrade|\btrading\b|\bswap|\bsafe|\brug|\bscam|\bcheck|\bverify|\bhold(ing)?\b|\binvest|\bape\b|\bdump/i],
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
  let candidates: Role[] = [];
  if (!match && goal) {
    const ids = SIGNALS.filter(([, re]) => re.test(goal)).map(([id]) => id);
    candidates = ROLES.filter((r) => ids.includes(r.id));
    if (candidates.length === 1) {
      match = candidates[0];
      how = "goal";
    }
  }
  if (!match) {
    return {
      matched: false,
      note: candidates.length > 1
        ? `Your goal fits more than one flow (${candidates.map((r) => r.id).join(", ")}). Pick one, or call recommend again with role set.`
        : goal
        ? "Could not tell which of these fits your goal. Pick the one closest to it, or call recommend again with role set to trader, creator or keeper."
        : "Say your goal in a few words (for example \"check a token before buying\"), or set role to trader, creator or keeper.",
      options: (candidates.length > 1 ? candidates : ROLES).map(view),
      limits: LIMITS,
    };
  }
  return { matched: true, matchedBy: how, ...view(match), limits: LIMITS };
}
