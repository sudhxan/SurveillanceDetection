// motion-engine.js: per-body-part motion detection.
//
// Input: raw landmark frames from any pose source (camera or simulation).
// Output, per tracked person and per frame:
//   - every joint's anatomical angles (degrees) and angular speed (deg/s)
//   - a 0..1 activity level and a debounced "moving" flag per joint
//   - what the moving part is doing right now ("Right elbow bending")
//   - completed-movement events with range of motion ("bent 12° → 118°")
//   - whole-body gestures and, with hand tracking, finger articulation
//
// Pipeline per frame: 1-Euro filter every landmark -> kinematics -> angular
// speed in the parent segment's frame -> activity envelope with hysteresis ->
// movement episodes -> gestures.

import { JOINTS, P, POSE_COUNT, HAND_COUNT } from './landmarks.js';
import { analyzePose, boneLengths } from './kinematics.js';
import { analyzeHand, fingerActivity, HAND_SHAPES } from './hand-analysis.js';
import { GestureDetector, OscillationDetector } from './gestures.js';
import { OneEuroVec3, ema } from '../core/one-euro.js';
import { RAD, angleBetween, rotationBetween, clamp } from '../core/vec3.js';

const verbs = (pos, neg, posPast, negPast) => ({ pos, neg, posPast, negPast });

/**
 * Behavior per joint type.
 *  display: the angle shown as the joint's headline value
 *  keys:    signed angles whose rate gives a direction verb (first = preferred)
 *  speed:   how angular speed is measured: 'angle' (rate of the display
 *           angle), 'dir' (limb direction in the parent frame), 'basis' (full
 *           3D rotation in the parent frame) or 'keys' (combined rate of all
 *           posture angles, so turning in place is not torso motion)
 *  dead/ref: deg/s at which activity starts / saturates
 */
export const JOINT_TYPES = Object.freeze({
  neck: {
    display: 'yaw', speed: 'basis', dead: 15, ref: 160, minDelta: 12,
    keys: {
      yaw: verbs('turning left', 'turning right', 'turned left', 'turned right'),
      pitch: verbs('looking up', 'looking down', 'looked up', 'looked down'),
      roll: verbs('tilting left', 'tilting right', 'tilted left', 'tilted right'),
    },
  },
  trunk: {
    display: 'lean', speed: 'keys', dead: 12, ref: 70, minDelta: 10,
    keys: {
      lean: verbs('bending forward', 'straightening up', 'bent forward', 'straightened up'),
      side: verbs('leaning left', 'leaning right', 'leaned left', 'leaned right'),
      twist: verbs('twisting left', 'twisting right', 'twisted left', 'twisted right'),
    },
  },
  shoulder: {
    display: 'elevation', speed: 'dir', dead: 15, ref: 200, minDelta: 15,
    keys: {
      elevation: verbs('raising', 'lowering', 'raised', 'lowered'),
      flexion: verbs('swinging forward', 'swinging back', 'swung forward', 'swung back'),
      abduction: verbs('moving out', 'moving in', 'moved out', 'moved in'),
    },
  },
  elbow: {
    display: 'flexion', speed: 'angle', dead: 18, ref: 280, minDelta: 15,
    keys: { flexion: verbs('bending', 'straightening', 'bent', 'straightened') },
  },
  wrist: {
    // The pose model's hand points are its noisiest: a wider dead zone keeps
    // jitter from reading as wrist motion.
    display: 'flexion', speed: 'angle', dead: 30, ref: 320, minDelta: 20,
    keys: { flexion: verbs('bending', 'straightening', 'bent', 'straightened') },
  },
  hip: {
    display: 'flexion', speed: 'dir', dead: 15, ref: 180, minDelta: 15,
    keys: {
      flexion: verbs('lifting', 'lowering', 'lifted', 'lowered'),
      abduction: verbs('swinging out', 'swinging in', 'swung out', 'swung in'),
    },
  },
  knee: {
    display: 'flexion', speed: 'angle', dead: 18, ref: 280, minDelta: 15,
    keys: { flexion: verbs('bending', 'straightening', 'bent', 'straightened') },
  },
  ankle: {
    display: 'dorsiflexion', speed: 'angle', dead: 25, ref: 240, minDelta: 12,
    keys: { dorsiflexion: verbs('flexing up', 'pointing down', 'flexed up', 'pointed down') },
  },
});

export const DEFAULT_FILTER = Object.freeze({
  world: { minCutoff: 1.0, beta: 6, dCutoff: 1.2 },
  // Heads turn slower than hands swing; steadier filtering on the 11 face points.
  face: { minCutoff: 0.7, beta: 4, dCutoff: 1.0 },
  image: { minCutoff: 1.0, beta: 3, dCutoff: 1.2 },
  hand: { minCutoff: 1.5, beta: 10, dCutoff: 1.2 },
});

const STOP_HOLD = 0.18;        // s below the dead zone before a movement ends
const MIN_VISIBILITY = 0.5;
const CALIBRATION_FRAMES = 40;
const HISTORY_SECS = 0.8;
const SPEED_WINDOW = 0.25;     // s; displacement window for angular speed
const NOISE_K = 4;             // dead zone = NOISE_K x learned noise floor
const NOISE_CAP = 1.25;        // learned noise floor <= NOISE_CAP x the type's base dead zone
const WARMUP = 0.8;            // s after a person appears before onsets count

const round1 = (v) => Math.round(v * 10) / 10;
/** Signed difference a - b in degrees, wrapped to (-180, 180]. */
const angleDiff = (a, b) => {
  const d = (((a - b) % 360) + 540) % 360 - 180;
  return d === -180 ? 180 : d;
};

/** Tracks one person: filtering, joint kinematics, activity, events. */
export class BodyMotionTracker {
  constructor({ id = 1, filter = DEFAULT_FILTER } = {}) {
    this.id = id;
    this.filterCfg = filter;
    this.worldF = Array.from({ length: POSE_COUNT },
      (_, i) => new OneEuroVec3(i <= P.mouthR ? filter.face : filter.world));
    this.imageF = Array.from({ length: POSE_COUNT }, () => new OneEuroVec3(filter.image));
    this.visibility = new Float32Array(POSE_COUNT);
    this.hands = { L: newHandTrack(), R: newHandTrack() };
    this.joints = Object.fromEntries(JOINTS.map((j) => [j.id, newJointTrack(JOINT_TYPES[j.type])]));
    this.gestures = new GestureDetector();
    this.calib = [];
    this.proportions = null;
    this.prevT = null;
    this.startT = null;
    this.lastSeen = 0;
  }

  /**
   * @param {object} person { world: [33], image?: [33], score?, hands?: {L?, R?} }
   * @param {number} t      seconds
   * @returns {{ state: object, events: object[] }}
   */
  update(person, t) {
    const dt = this.prevT === null ? 0 : Math.min(0.25, Math.max(1e-3, t - this.prevT));
    this.prevT = t;
    this.startT ??= t;
    this.lastSeen = t;

    const landmarks = new Array(POSE_COUNT);
    const image = new Array(POSE_COUNT);
    for (let i = 0; i < POSE_COUNT; i++) {
      const w = person.world[i];
      landmarks[i] = this.worldF[i].filter(w, t);
      const im = person.image?.[i];
      image[i] = im ? this.imageF[i].filter({ x: im.x, y: im.y, z: 0 }, t) : null;
      const v = w.visibility ?? 1;
      this.visibility[i] = dt === 0 ? v : ema(this.visibility[i], v, dt, 0.08);
    }

    const { frames, joints: kin } = analyzePose(landmarks);
    const events = [];
    const jointStates = {};
    for (const spec of JOINTS) {
      jointStates[spec.id] = this.updateJoint(spec, kin[spec.id], dt, t, events);
    }

    const hands = {};
    for (const side of ['L', 'R']) hands[side] = this.updateHand(side, person.hands?.[side], dt, t, events);

    this.calibrate(landmarks);

    let dominant = null;
    for (const j of Object.values(jointStates)) {
      if (j.moving && (!dominant || j.activity > dominant.activity)) dominant = j;
    }

    const state = {
      id: this.id,
      t,
      score: person.score ?? 1,
      landmarks,
      image,
      visibility: this.visibility,
      frames,
      joints: jointStates,
      hands,
      dominant: dominant ? dominant.id : null,
      summary: dominant ? `${dominant.label} ${dominant.verb ?? 'moving'}` : 'Holding still',
      proportions: this.proportions,
      segmentActivity: segmentActivity(jointStates, hands),
    };

    const g = this.gestures.update(state, t);
    state.gestures = g.active;
    for (const e of g.events) events.push(e);
    for (const e of events) { e.t = t; e.trackId = this.id; }
    return { state, events };
  }

  updateJoint(spec, kin, dt, t, events) {
    const type = JOINT_TYPES[spec.type];
    const jt = this.joints[spec.id];
    const confidence = Math.min(...spec.landmarks.map((i) => this.visibility[i]));
    const visible = confidence >= MIN_VISIBILITY;
    const angles = kin.angles;

    // Speed is measured over a short window (net displacement / time), not
    // frame to frame: sustained motion adds up across the window while
    // landmark jitter largely cancels, so slow movements stay detectable.
    const hist = jt.history;
    if (visible) {
      hist.push({ t, kin, speed: 0 });
      while (hist.length && t - hist[0].t > HISTORY_SECS) hist.shift();
    } else {
      hist.length = 0;
    }
    let ref = null;
    for (let i = hist.length - 2; i >= 0; i--) {
      ref = hist[i];
      if (t - hist[i].t >= SPEED_WINDOW) break;
    }
    const span = ref ? t - ref.t : 0;
    let speed = 0;
    if (visible && span >= 0.05) {
      let sumSq = 0;
      for (const k of Object.keys(type.keys)) {
        const reliable = reliableKey(kin, k) && reliableKey(ref.kin, k);
        const r = reliable ? angleDiff(angles[k], ref.kin.angles[k]) / span : 0;
        jt.keyRate[k] = ema(jt.keyRate[k] ?? 0, r, dt, 0.05);
        sumSq += r * r;
      }
      if (type.speed === 'dir') speed = angleBetween(ref.kin.dir, kin.dir) * RAD / span;
      else if (type.speed === 'basis') speed = rotationBetween(ref.kin.basis, kin.basis) * RAD / span;
      else if (type.speed === 'angle') speed = Math.abs(angleDiff(angles[type.display], ref.kin.angles[type.display])) / span;
      else speed = Math.sqrt(sumSq);
      hist[hist.length - 1].speed = speed;
    }

    jt.rate = dt > 0 ? ema(jt.rate, speed, dt, 0.03) : 0;

    // Adaptive noise floor: the joint's mean apparent speed while still,
    // learned continuously. Cameras, lighting and distance change landmark
    // jitter, so the dead zone scales with the measured noise instead of a
    // fixed guess. Jitter peaks reach about 4x their mean, hence NOISE_K. It
    // learns fast while a person first appears, and is capped so that slow
    // drift can never raise the dead zone until real motion is masked.
    const warm = t - this.startT < WARMUP;
    if (visible && !jt.moving && dt > 0) {
      jt.noise = Math.min(ema(jt.noise, jt.rate, dt, warm ? 0.25 : 2), type.dead * NOISE_CAP);
    }
    const dead = Math.max(type.dead, NOISE_K * jt.noise);
    jt.deadZone = dead;

    // Visual intensity 0..1 (drives glow and bars).
    const full = Math.max(type.ref, dead * 3);
    const target = visible ? clamp((jt.rate - dead * 0.5) / (full - dead * 0.5), 0, 1) : 0;
    if (dt > 0) jt.activity = ema(jt.activity, target, dt, target > jt.activity ? 0.03 : 0.2);

    // Debounced moving flag: above the noise dead zone for two frames starts
    // a movement; below 70% of it for STOP_HOLD ends one.
    jt.above = visible && jt.rate > dead ? jt.above + 1 : 0;
    if (!jt.moving && jt.above >= 2 && !warm) {
      jt.moving = true;
      // Backdate the start to when the joint really began to move. Windowed
      // speed lags by about half a window, so step back that much further.
      let origin = hist.length - 1;
      while (origin > 0 && hist[origin].speed > dead * 0.3) origin--;
      const tStart = hist[origin].t - SPEED_WINDOW / 2;
      while (origin > 0 && hist[origin - 1].t >= tStart) origin--;
      const from = hist[origin];
      jt.episode = {
        t0: from.t, start: { ...from.kin.angles }, startKin: from.kin, peak: 0,
        // Counts swings of at least minDelta in the headline angle.
        osc: new OscillationDetector({
          hysteresis: type.minDelta * 0.4, minAmplitude: type.minDelta, window: Infinity, minReversals: 1,
        }),
      };
      for (let i = origin; i < hist.length; i++) {
        jt.episode.osc.push(hist[i].kin.angles[type.display], hist[i].t);
      }
    } else if (jt.moving) {
      const quiet = !visible || jt.rate < dead * 0.7;
      jt.quietSince = quiet ? (jt.quietSince ?? t) : null;
      if (!visible || (quiet && t - jt.quietSince >= STOP_HOLD)) {
        jt.moving = false;
        const ev = visible ? summarizeEpisode(spec, type, jt.episode, kin, t) : null;
        if (ev) events.push(ev);
        jt.episode = null;
        jt.quietSince = null;
      }
    }
    if (jt.moving && jt.episode) {
      jt.episode.peak = Math.max(jt.episode.peak, jt.rate);
      jt.episode.osc.push(angles[type.display], t);
    }

    let verb = null;
    if (jt.moving) {
      let best = null, bestMag = 0;
      for (const [k, v] of Object.entries(type.keys)) {
        const mag = Math.abs(jt.keyRate[k] ?? 0) * (k === type.display ? 1 : 0.8);
        if (mag > bestMag) { bestMag = mag; best = [k, v]; }
      }
      if (best) verb = (jt.keyRate[best[0]] ?? 0) >= 0 ? best[1].pos : best[1].neg;
    }

    const rounded = {};
    for (const [k, v] of Object.entries(angles)) rounded[k] = round1(v);
    return {
      id: spec.id,
      label: spec.label,
      type: spec.type,
      side: spec.side,
      segment: spec.segment,
      angles: rounded,
      value: round1(angles[type.display]),
      valueKey: type.display,
      rate: Math.round(jt.rate),
      activity: jt.activity,
      moving: jt.moving,
      verb,
      confidence,
      visible,
    };
  }

  updateHand(side, hand, dt, t, events) {
    const ht = this.hands[side];
    if (!hand?.world || hand.world.length < HAND_COUNT) {
      if (ht.analysis && t - ht.lastSeen > 0.4) {
        ht.filters.forEach((f) => f.reset());
        ht.analysis = null;
        ht.shape = null;
        ht.pendingShape = null;
      }
      return ht.analysis && t - ht.lastSeen <= 0.4 ? ht.out : null;
    }
    ht.lastSeen = t;
    const L = hand.world.map((p, i) => ht.filters[i].filter(p, t));
    const analysis = analyzeHand(L);
    const act = fingerActivity(ht.analysis, analysis, dt);
    ht.activity = dt > 0 ? ema(ht.activity, clamp((act - 0.4) / 2.5, 0, 1), dt, 0.12) : 0;
    ht.analysis = analysis;

    // A hand shape must hold for 250 ms before it is reported.
    if (analysis.shape !== ht.pendingShape) { ht.pendingShape = analysis.shape; ht.pendingSince = t; }
    if (ht.pendingShape !== ht.shape && t - ht.pendingSince >= 0.25) {
      ht.shape = ht.pendingShape;
      if (ht.shape) {
        events.push({
          type: 'gesture', id: `hand_${ht.shape}_${side}`,
          text: `${side === 'L' ? 'Left' : 'Right'} hand: ${HAND_SHAPES[ht.shape]}`, detail: '',
        });
      }
    }
    ht.out = {
      side,
      landmarks: L,
      image: hand.image ?? null,
      fingers: analysis.fingers,
      pinch: analysis.pinch,
      shape: ht.shape,
      shapeLabel: ht.shape ? HAND_SHAPES[ht.shape] : null,
      activity: ht.activity,
    };
    return ht.out;
  }

  /** Median bone lengths over the first well-seen frames fit the rig to the person. */
  calibrate(L) {
    if (this.proportions) return;
    const key = [P.shoulderL, P.shoulderR, P.elbowL, P.elbowR, P.wristL, P.wristR,
      P.hipL, P.hipR, P.kneeL, P.kneeR, P.ankleL, P.ankleR];
    if (Math.min(...key.map((i) => this.visibility[i])) < 0.6) return;
    this.calib.push(boneLengths(L));
    if (this.calib.length < CALIBRATION_FRAMES) return;
    const out = {};
    for (const k of Object.keys(this.calib[0])) {
      const vals = this.calib.map((c) => c[k]).sort((a, b) => a - b);
      out[k] = vals[Math.floor(vals.length / 2)];
    }
    this.proportions = out;
    this.calib = [];
  }
}

/** Planar limb angles are only meaningful when the limb lies near that plane. */
const reliableKey = (kin, k) => (kin?.weights?.[k] ?? 1) > 0.35;

function newJointTrack(type) {
  return {
    rate: 0, activity: 0, above: 0, moving: false, keyRate: {}, episode: null, quietSince: null,
    history: [], noise: type.dead / NOISE_K, deadZone: type.dead,
  };
}

function newHandTrack() {
  return {
    filters: Array.from({ length: HAND_COUNT }, () => new OneEuroVec3(DEFAULT_FILTER.hand)),
    analysis: null, activity: 0, lastSeen: -Infinity, shape: null, pendingShape: null, pendingSince: 0, out: null,
  };
}

/** Turn a finished movement episode into a readable event, or null if trivial. */
function summarizeEpisode(spec, type, ep, endKin, t) {
  if (!ep) return null;
  const end = endKin.angles;
  const duration = t - ep.t0;
  let best = null, bestMag = 0;
  for (const [k, v] of Object.entries(type.keys)) {
    if (!reliableKey(ep.startKin, k) || !reliableKey(endKin, k)) continue;
    const delta = angleDiff(end[k], ep.start[k]);
    const mag = Math.abs(delta) * (k === type.display ? 1 : 0.8);
    if (mag > bestMag) { bestMag = mag; best = { k, v, delta }; }
  }
  const timing = `${duration.toFixed(1)} s · peak ${Math.round(ep.peak)}°/s`;
  if (best && Math.abs(best.delta) >= type.minDelta) {
    const from = Math.round(ep.start[best.k]);
    const to = Math.round(end[best.k]);
    return {
      type: 'movement', joint: spec.id, key: best.k, from, to, duration, peak: Math.round(ep.peak),
      text: `${spec.label} ${best.delta > 0 ? best.v.posPast : best.v.negPast} ${from}° → ${to}°`,
      detail: timing,
    };
  }
  const reversals = ep.osc.reversals.length;
  if (reversals >= 2) {
    const cycles = Math.floor((reversals + 1) / 2);
    return {
      type: 'movement', joint: spec.id, key: type.display, duration, peak: Math.round(ep.peak),
      reversals,
      text: `${spec.label} moved back and forth ×${cycles}`,
      detail: timing,
    };
  }
  return null;
}

/** Activity per rig segment; the hand also lights up for finger motion. */
function segmentActivity(joints, hands) {
  const out = {};
  for (const j of Object.values(joints)) out[j.segment] = j.activity;
  for (const side of ['L', 'R']) {
    if (hands[side]) out[`hand${side}`] = Math.max(out[`hand${side}`], hands[side].activity);
  }
  return out;
}

/**
 * Multi-person tracking: keeps one BodyMotionTracker per person, matching
 * detections frame to frame by the hip position in the image.
 */
export class PoseTracker {
  constructor({ maxTracks = 4, lostAfter = 0.8, matchRadius = 0.25 } = {}) {
    this.maxTracks = maxTracks;
    this.lostAfter = lostAfter;
    this.matchRadius = matchRadius;
    this.tracks = new Map();
    this.nextId = 1;
    this.lastStates = new Map();
  }

  reset() {
    this.tracks.clear();
    this.lastStates.clear();
    this.nextId = 1;
  }

  /**
   * @param {{ t: number, people: object[] }} frame
   * @returns {{ tracks: object[], events: object[] }}
   */
  update(frame) {
    const { t } = frame;
    const events = [];
    const people = (frame.people ?? []).slice(0, this.maxTracks);
    const free = new Set(this.tracks.keys());
    const assignments = [];

    for (const person of people) {
      const c = hipCenter(person);
      let bestId = null, bestD = this.matchRadius;
      for (const id of free) {
        const prev = this.lastStates.get(id);
        const pc = prev ? hipCenterOfState(prev) : null;
        const d = c && pc ? Math.hypot(c.x - pc.x, c.y - pc.y) : (people.length === 1 ? 0 : Infinity);
        if (d < bestD) { bestD = d; bestId = id; }
      }
      if (bestId === null && free.size && !c) bestId = free.values().next().value;
      if (bestId === null) {
        bestId = this.nextId++;
        this.tracks.set(bestId, new BodyMotionTracker({ id: bestId }));
        events.push({ type: 'system', text: `Person ${bestId} detected`, detail: '', t, trackId: bestId });
      }
      free.delete(bestId);
      assignments.push([bestId, person]);
    }

    for (const [id, person] of assignments) {
      const { state, events: ev } = this.tracks.get(id).update(person, t);
      this.lastStates.set(id, state);
      events.push(...ev);
    }

    for (const id of [...this.tracks.keys()]) {
      if (t - this.tracks.get(id).lastSeen > this.lostAfter) {
        this.tracks.delete(id);
        this.lastStates.delete(id);
        events.push({ type: 'system', text: `Person ${id} left view`, detail: '', t, trackId: id });
      }
    }

    const tracks = [...this.tracks.keys()]
      .filter((id) => assignments.some(([a]) => a === id))
      .sort((a, b) => a - b)
      .map((id) => this.lastStates.get(id));
    return { tracks, events };
  }
}

function hipCenter(person) {
  const a = person.image?.[P.hipL], b = person.image?.[P.hipR];
  return a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null;
}

function hipCenterOfState(s) {
  const a = s.image?.[P.hipL], b = s.image?.[P.hipR];
  return a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null;
}
