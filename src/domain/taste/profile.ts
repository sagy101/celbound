export type Features = Record<string, number>;
export interface Observation {
  key: string;
  features: Features;
  at: number;
  weight: number;
}
export interface Profile {
  at: number;
  weights: Features;
  events: Record<string, Observation>;
}
const year = 365 * 86400000;
const decay = (elapsed: number) => 2 ** (-Math.max(0, elapsed) / year);
function apply(weights: Features, event: Observation, now: number, sign: number) {
  const scale = event.weight * decay(now - event.at) * sign;
  for (const [key, relevance] of Object.entries(event.features)) {
    const value = (weights[key] ?? 0) + relevance * scale;
    weights[key] = Math.abs(value) < 1e-9 ? 0 : value;
  }
}
export function updateProfile(
  previous: Profile | undefined,
  events: readonly Observation[],
  now: number,
): Profile {
  const weights: Features = {},
    saved = { ...previous?.events };
  if (previous)
    for (const [key, weight] of Object.entries(previous.weights))
      weights[key] = weight * decay(now - previous.at);
  for (const event of events) {
    const old = saved[event.key];
    if (
      old?.at === event.at &&
      old.weight === event.weight &&
      JSON.stringify(old.features) === JSON.stringify(event.features)
    )
      continue;
    if (old) apply(weights, old, now, -1);
    apply(weights, event, now, 1);
    saved[event.key] = event;
  }
  return { at: now, weights, events: saved };
}
export function contribution(weight: number, relevance: number) {
  return Math.sign(weight) * Math.log1p(Math.abs(weight)) * relevance;
}
export function affinity(weights: Features, features: Features) {
  let sum = 0,
    relevance = 0;
  for (const [key, r] of Object.entries(features)) {
    sum += contribution(weights[key] ?? 0, r);
    relevance += r;
  }
  return relevance ? sum / Math.sqrt(relevance) : 0;
}

// Historical context is undated and must never enter the persisted, decaying event profile.
export function withContext(profile: Profile, context: Features = {}): Features {
  const weights = { ...profile.weights };
  for (const [feature, value] of Object.entries(context))
    weights[feature] = (weights[feature] ?? 0) + value;
  return weights;
}
