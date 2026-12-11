// synthetic-pose.js: a forward-kinematics body that emits MediaPipe-shaped
// landmarks from known joint angles.
//
// Two uses: (1) unit tests feed known angles in and check the engine measures
// the same angles back out; (2) the in-app demo, clearly labelled SIMULATED,
// lets you see the body-part pipeline work without a camera.

import { P, POSE_COUNT, H, HAND_COUNT } from './landmarks.js';
import {
  DEG, v3, add, fromLocal, chain, rotX, rotY, rotZ, IDENTITY, norm, lerp as lerpV,
} from '../core/vec3.js';

export const BODY = Object.freeze({
  hipHalf: 0.095, shoulderHalf: 0.18, spine: 0.5, neck: 0.2,
  upperArm: 0.28, forearm: 0.26, thigh: 0.43, shin: 0.41,
});

/** Joint angles in degrees. Sign conventions match kinematics.js. */
export const NEUTRAL = Object.freeze({
  bodyYaw: 0, lean: 0, side: 0, twist: 0,
  headYaw: 0, headPitch: 0, headRoll: 0,
  shoulderFlexL: 0, shoulderAbdL: 8, shoulderRotL: 0, elbowL: 8, wristL: 0,
  shoulderFlexR: 0, shoulderAbdR: 8, shoulderRotR: 0, elbowR: 8, wristR: 0,
  hipFlexL: 0, hipAbdL: 3, kneeL: 2, ankleL: 0,
  hipFlexR: 0, hipAbdR: 3, kneeR: 2, ankleR: 0,
  offsetX: 0, offsetY: 0,
});

const pt = (p, visibility = 0.99) => ({ x: p.x, y: p.y, z: p.z, visibility });

/**
 * Landmarks for a pose.
 * @param {object} params partial joint angles (degrees), merged over NEUTRAL
 * @returns {{ world: object[], image: object[], frames: object }}
 */
export function synthesizePose(params = {}) {
  const q = { ...NEUTRAL, ...params };
  const W = new Array(POSE_COUNT);
  const pelvis = rotY(q.bodyYaw * DEG);
  const hipMid = v3(0, 0, 0);
  const at = (B, origin, local) => add(origin, fromLocal(B, local));

  W[P.hipL] = at(pelvis, hipMid, v3(BODY.hipHalf, 0, 0));
  W[P.hipR] = at(pelvis, hipMid, v3(-BODY.hipHalf, 0, 0));

  const chest = chain(pelvis, rotX(q.lean * DEG), rotZ(-q.side * DEG), rotY(q.twist * DEG));
  const shMid = at(chest, hipMid, v3(0, BODY.spine, 0));
  W[P.shoulderL] = at(chest, shMid, v3(BODY.shoulderHalf, 0, 0));
  W[P.shoulderR] = at(chest, shMid, v3(-BODY.shoulderHalf, 0, 0));

  const head = chain(chest, rotY(q.headYaw * DEG), rotX(-q.headPitch * DEG), rotZ(-q.headRoll * DEG));
  const earMid = at(head, shMid, v3(0, BODY.neck, 0));
  const face = [
    [P.earL, 0.075, 0, 0], [P.earR, -0.075, 0, 0],
    [P.eyeInnerL, 0.018, 0, 0.085], [P.eyeL, 0.032, 0, 0.082], [P.eyeOuterL, 0.046, 0, 0.074],
    [P.eyeInnerR, -0.018, 0, 0.085], [P.eyeR, -0.032, 0, 0.082], [P.eyeOuterR, -0.046, 0, 0.074],
    [P.nose, 0, -0.03, 0.105], [P.mouthL, 0.025, -0.065, 0.088], [P.mouthR, -0.025, -0.065, 0.088],
  ];
  for (const [i, x, y, z] of face) W[i] = at(head, earMid, v3(x, y, z));

  const frames = { pelvis, chest, head, hand: {}, foot: {} };
  for (const [s, sign] of [['L', 1], ['R', -1]]) {
    const upper = chain(chest,
      rotZ(sign * q[`shoulderAbd${s}`] * DEG),
      rotX(-q[`shoulderFlex${s}`] * DEG),
      rotY(sign * q[`shoulderRot${s}`] * DEG));
    const sh = W[P[`shoulder${s}`]];
    const el = at(upper, sh, v3(0, -BODY.upperArm, 0));
    const fore = chain(upper, rotX(-q[`elbow${s}`] * DEG));
    const wr = at(fore, el, v3(0, -BODY.forearm, 0));
    const hand = chain(fore, rotX(-q[`wrist${s}`] * DEG));
    W[P[`elbow${s}`]] = el;
    W[P[`wrist${s}`]] = wr;
    W[P[`index${s}`]] = at(hand, wr, v3(0, -0.085, 0.022));
    W[P[`pinky${s}`]] = at(hand, wr, v3(0, -0.075, -0.024));
    W[P[`thumb${s}`]] = at(hand, wr, v3(0, -0.045, 0.04));
    frames.hand[s] = hand;

    const thigh = chain(pelvis, rotZ(sign * q[`hipAbd${s}`] * DEG), rotX(-q[`hipFlex${s}`] * DEG));
    const hp = W[P[`hip${s}`]];
    const kn = at(thigh, hp, v3(0, -BODY.thigh, 0));
    const shin = chain(thigh, rotX(q[`knee${s}`] * DEG));
    const an = at(shin, kn, v3(0, -BODY.shin, 0));
    const foot = chain(shin, rotX(-q[`ankle${s}`] * DEG));
    W[P[`knee${s}`]] = kn;
    W[P[`ankle${s}`]] = an;
    W[P[`heel${s}`]] = at(foot, an, v3(0, -0.065, -0.055));
    W[P[`toe${s}`]] = at(foot, an, v3(0, -0.065, 0.15));
    frames.foot[s] = foot;
  }

  const k = 0.27; // image units per meter (person ~ half the frame tall)
  const world = W.map((p) => pt(p));
  const image = W.map((p) => ({ x: 0.5 + q.offsetX + p.x * k, y: 0.55 + q.offsetY - p.y * k, z: 0, visibility: 0.99 }));
  return { world, image, frames };
}

// ---------- hands ----------

const FINGER_BASES = [
  { mcp: H.indexMcp, at: [0.025, 0.09, 0], len: [0.044, 0.025, 0.021], splay: 4 },
  { mcp: H.middleMcp, at: [0.002, 0.095, 0], len: [0.05, 0.029, 0.023], splay: 0 },
  { mcp: H.ringMcp, at: [-0.019, 0.09, 0], len: [0.046, 0.027, 0.022], splay: -4 },
  { mcp: H.pinkyMcp, at: [-0.037, 0.08, 0], len: [0.035, 0.02, 0.019], splay: -9 },
];
const THUMB_EXT = norm(v3(0.75, 0.6, 0.25));
const THUMB_CURLED = [norm(v3(0.55, 0.65, 0.5)), norm(v3(-0.3, 0.5, 0.8)), norm(v3(-0.8, 0, 0.6))];
const THUMB_LEN = [0.04, 0.032, 0.027];

/**
 * 21 hand landmarks for given finger curls (0 straight .. 1 fully curled).
 * Built in a canonical frame (x toward the thumb, y along the fingers, z out of
 * the palm) and mapped onto the given world axes, which carry the handedness.
 * @param {{thumb,index,middle,ring,pinky}} curls
 * @param {{thumb: object, finger: object, palm: object}} axes world unit vectors
 * @param {object} [origin] world position of the wrist
 */
export function synthesizeHand(curls, axes, origin = v3()) {
  const local = new Array(HAND_COUNT);
  local[H.wrist] = v3(0, 0, 0);
  FINGER_BASES.forEach((f, n) => {
    const c = [curls.index, curls.middle, curls.ring, curls.pinky][n] ?? 0;
    const bends = [c * 85, c * 105, c * 65];
    let p = v3(...f.at);
    local[f.mcp] = p;
    let cum = 0;
    for (let k = 0; k < 3; k++) {
      cum += bends[k];
      const dir = fromLocal(chain(rotZ(-f.splay * DEG), rotX(cum * DEG)), v3(0, 1, 0));
      p = add(p, { x: dir.x * f.len[k], y: dir.y * f.len[k], z: dir.z * f.len[k] });
      local[f.mcp + 1 + k] = p;
    }
  });
  const tc = curls.thumb ?? 0;
  let p = v3(0.02, 0.025, 0.005);
  local[H.thumbCmc] = p;
  for (let k = 0; k < 3; k++) {
    const dir = norm(lerpV(THUMB_EXT, THUMB_CURLED[k], tc));
    p = add(p, { x: dir.x * THUMB_LEN[k], y: dir.y * THUMB_LEN[k], z: dir.z * THUMB_LEN[k] });
    local[H.thumbCmc + 1 + k] = p;
  }
  return local.map((l) => {
    const w = {
      x: origin.x + axes.thumb.x * l.x + axes.finger.x * l.y + axes.palm.x * l.z,
      y: origin.y + axes.thumb.y * l.x + axes.finger.y * l.y + axes.palm.y * l.z,
      z: origin.z + axes.thumb.z * l.x + axes.finger.z * l.y + axes.palm.z * l.z,
    };
    return pt(w);
  });
}

/** World axes of a synthetic body's hand (fingers along -y of the hand frame). */
export function handAxes(handFrame, side) {
  const sign = side === 'L' ? 1 : -1;
  const f = handFrame ?? IDENTITY;
  return {
    finger: { x: -f.y.x, y: -f.y.y, z: -f.y.z },
    thumb: { ...f.z },
    palm: { x: -sign * f.x.x, y: -sign * f.x.y, z: -sign * f.x.z },
  };
}

export const HAND_PRESETS = Object.freeze({
  relaxed: { thumb: 0.25, index: 0.2, middle: 0.25, ring: 0.3, pinky: 0.32 },
  open: { thumb: 0, index: 0, middle: 0, ring: 0, pinky: 0 },
  fist: { thumb: 1, index: 1, middle: 1, ring: 1, pinky: 1 },
  point: { thumb: 1, index: 0, middle: 1, ring: 1, pinky: 1 },
  victory: { thumb: 1, index: 0, middle: 0, ring: 1, pinky: 1 },
  thumbsUp: { thumb: 0, index: 1, middle: 1, ring: 1, pinky: 1 },
});

/** One synthetic person: body landmarks plus both hands. */
export function synthesizePerson(params = {}, hands = { L: HAND_PRESETS.relaxed, R: HAND_PRESETS.relaxed }) {
  const body = synthesizePose(params);
  const out = { world: body.world, image: body.image, score: 0.99, hands: {} };
  for (const s of ['L', 'R']) {
    if (!hands[s]) continue;
    const wrist = body.world[P[`wrist${s}`]];
    const world = synthesizeHand(hands[s], handAxes(body.frames.hand[s], s), wrist);
    const wi = body.image[P[`wrist${s}`]];
    const image = world.map((w) => ({
      x: wi.x + (w.x - wrist.x) * 0.27, y: wi.y - (w.y - wrist.y) * 0.27, z: 0,
    }));
    out.hands[s] = { world, image };
  }
  return out;
}
