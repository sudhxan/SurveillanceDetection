// Shared helpers for engine tests: deterministic noise and sequence playback.
import { synthesizePerson, HAND_PRESETS } from '../web/js/motion/synthetic-pose.js';
import { PoseTracker } from '../web/js/motion/motion-engine.js';

/** Seeded PRNG (mulberry32) so noisy tests are reproducible. */
export function rng(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gaussian(rand) {
  let u = 0, v = 0;
  while (!u) u = rand();
  while (!v) v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/**
 * Play a pose script through a PoseTracker.
 * @param {(t:number) => object | {params, hands}} script  pose params at time t
 * @param {object} o { duration, fps, noise (m), seed }
 * @returns {{ frames: {t, state}[], events: object[] }}
 */
export function play(script, { duration, fps = 30, noise = 0, seed = 7 } = {}) {
  const rand = rng(seed);
  const jitter = (p) => (noise
    ? { ...p, x: p.x + gaussian(rand) * noise, y: p.y + gaussian(rand) * noise, z: p.z + gaussian(rand) * noise * 2 }
    : p);
  const tracker = new PoseTracker();
  const frames = [];
  const events = [];
  for (let i = 0; i <= Math.round(duration * fps); i++) {
    const t = i / fps;
    const out = script(t);
    const { params, hands } = out.params ? out : { params: out, hands: undefined };
    const person = synthesizePerson(params, hands ?? { L: HAND_PRESETS.relaxed, R: HAND_PRESETS.relaxed });
    person.world = person.world.map(jitter);
    const r = tracker.update({ t, people: [person] });
    frames.push({ t, state: r.tracks[0] });
    events.push(...r.events);
  }
  return { frames, events };
}

export const smoothstep = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/** Ramp a value from a to b between t0 and t1. */
export const ramp = (t, t0, t1, a, b) => a + (b - a) * smoothstep((t - t0) / (t1 - t0));

export const movementEvents = (events, joint) =>
  events.filter((e) => e.type === 'movement' && (!joint || e.joint === joint));
export const gestureEvents = (events) => events.filter((e) => e.type === 'gesture');
