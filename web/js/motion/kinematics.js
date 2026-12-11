// kinematics.js: anatomical joint angles from 33 pose landmarks.
//
// Every angle is measured in the parent segment's own frame (arm relative to
// the chest, thigh relative to the pelvis, head relative to the chest), so the
// readings describe the body part's motion, not where the person stands or
// which way they face the camera. All angles are in degrees.

import { P } from './landmarks.js';
import {
  RAD, sub, mid, dot, norm, cross, clamp, angleBetween, toLocal, relBasis,
  frameXY, frameXZ, v3,
} from '../core/vec3.js';

const UP = v3(0, 1, 0);
const DOWN = v3(0, -1, 0);

/** Left-right pairs on the face, used together to steady the head frame. */
const FACE_PAIRS = [
  [P.earL, P.earR, 1], [P.eyeOuterL, P.eyeOuterR, 0.6], [P.eyeL, P.eyeR, 0.45],
  [P.eyeInnerL, P.eyeInnerR, 0.3], [P.mouthL, P.mouthR, 0.4],
];
const FACE_FRONT = [P.eyeInnerL, P.eyeL, P.eyeOuterL, P.eyeInnerR, P.eyeR, P.eyeOuterR, P.nose, P.mouthL, P.mouthR];

/**
 * Head frame from all 11 face points: the lateral axis averages five
 * left-right pairs and "forward" runs from the ears to the face centroid.
 * Using every point cuts orientation noise well below ears + eyes alone.
 */
function headFrame(L, earMid) {
  let x = v3();
  for (const [a, b, w] of FACE_PAIRS) {
    x = { x: x.x + (L[a].x - L[b].x) * w, y: x.y + (L[a].y - L[b].y) * w, z: x.z + (L[a].z - L[b].z) * w };
  }
  let c = v3();
  for (const i of FACE_FRONT) c = { x: c.x + L[i].x, y: c.y + L[i].y, z: c.z + L[i].z };
  const n = FACE_FRONT.length;
  const face = { x: c.x / n, y: c.y / n, z: c.z / n };
  const f0 = frameXZ(x, sub(face, earMid));
  // The face centroid sits below the ear line (nose and mouth pull it down),
  // so raw "forward" points slightly down. Rotate it up about the head's own
  // lateral axis so a level head reads 0 pitch in any orientation.
  const z = {
    x: f0.z.x * FACE_TILT_COS + f0.y.x * FACE_TILT_SIN,
    y: f0.z.y * FACE_TILT_COS + f0.y.y * FACE_TILT_SIN,
    z: f0.z.z * FACE_TILT_COS + f0.y.z * FACE_TILT_SIN,
  };
  return frameXZ(f0.x, z);
}
/** Neutral downward tilt of (face centroid - ear midpoint): about 12 degrees. */
const FACE_TILT = Math.asin(0.2052);
const FACE_TILT_COS = Math.cos(FACE_TILT);
const FACE_TILT_SIN = Math.sin(FACE_TILT);

/** Body frames: pelvis and chest share the spine as "up"; head uses the whole face. */
export function bodyFrames(L) {
  const hipMid = mid(L[P.hipL], L[P.hipR]);
  const shoulderMid = mid(L[P.shoulderL], L[P.shoulderR]);
  const earMid = mid(L[P.earL], L[P.earR]);
  const spine = sub(shoulderMid, hipMid);
  const pelvis = frameXY(sub(L[P.hipL], L[P.hipR]), spine);
  const chest = frameXY(sub(L[P.shoulderL], L[P.shoulderR]), spine);
  const head = headFrame(L, earMid);
  return { pelvis, chest, head, hipMid, shoulderMid, earMid, spine };
}

/**
 * Elevation / flexion / abduction of a limb direction d (unit, parent frame).
 * flexion: swing forward in the sagittal plane; abduction: swing outward in
 * the frontal plane; elevation: total angle away from hanging straight down;
 * plane: azimuth of the limb around the vertical axis (0 front, 90 side).
 */
function limbAngles(dLocal, outSign) {
  const down = -dLocal.y;
  const out = dLocal.x * outSign;
  return {
    elevation: angleBetween(dLocal, DOWN) * RAD,
    flexion: Math.atan2(dLocal.z, down) * RAD,
    abduction: Math.atan2(out, down) * RAD,
    plane: Math.atan2(out, dLocal.z) * RAD,
  };
}

/**
 * How well-defined each planar angle is. A planar angle is atan2(perp, down);
 * it becomes unstable (flips between +180 and -180) once the limb is at or
 * above horizontal while hardly leaning into that plane, e.g. "abduction" of
 * an arm raised straight forward. Weight = |(perp, max(down, 0))|.
 */
function limbWeights(dLocal, outSign) {
  const down = Math.max(0, -dLocal.y);
  return {
    flexion: Math.hypot(dLocal.z, down),
    abduction: Math.hypot(dLocal.x * outSign, down),
  };
}

/** Yaw (turn left +), pitch (look up +), roll (tilt left +) of `rel`. */
function headAngles(rel) {
  const f = rel.z;
  const yaw = Math.atan2(f.x, f.z);
  const pitch = Math.asin(clamp(f.y, -1, 1));
  // Undo yaw then pitch; what remains of the head's x axis is pure roll.
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const x1 = { x: cy * rel.x.x - sy * rel.x.z, y: rel.x.y, z: sy * rel.x.x + cy * rel.x.z };
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const x2y = cp * x1.y - sp * x1.z;
  const roll = Math.atan2(-x2y, x1.x);
  return { yaw: yaw * RAD, pitch: pitch * RAD, roll: roll * RAD };
}

/** Trunk posture: lean forward (+) / back, side lean (left +), twist (left +). */
function trunkAngles(F) {
  const spine = norm(F.spine);
  const hipX = F.pelvis.x;
  const fwdH = norm(cross(hipX, UP));
  const sideH = norm(cross(UP, fwdH));
  const lean = Math.atan2(dot(spine, fwdH), dot(spine, UP)) * RAD;
  const side = Math.asin(clamp(dot(spine, sideH), -1, 1)) * RAD;
  const sx = F.chest.x;
  const twist = Math.atan2(-dot(sx, F.pelvis.z), dot(sx, F.pelvis.x)) * RAD;
  return { lean, side, twist };
}

/**
 * Analyze one pose.
 * @param {Array<{x,y,z}>} L 33 landmarks in the scene frame (meters)
 * @returns {{frames, joints}} joints[id] = { angles, weights?, dir?, basis? }
 *   `dir` / `basis` are the rotating part's orientation in its parent frame,
 *   which the engine differentiates to get angular speed. `weights` (0..1)
 *   say how well-defined each planar angle currently is.
 */
export function analyzePose(L) {
  const F = bodyFrames(L);
  const joints = {};

  const headRel = relBasis(F.chest, F.head);
  joints.neck = { angles: headAngles(headRel), basis: headRel };
  joints.trunk = { angles: trunkAngles(F), basis: F.chest };

  for (const [s, sign] of [['L', 1], ['R', -1]]) {
    const sh = L[P[`shoulder${s}`]], el = L[P[`elbow${s}`]], wr = L[P[`wrist${s}`]];
    const upper = norm(sub(el, sh));
    const fore = norm(sub(wr, el));
    const handTip = mid(L[P[`index${s}`]], L[P[`pinky${s}`]]);
    const hand = norm(sub(handTip, wr));
    const upperLocal = toLocal(F.chest, upper);
    joints[`shoulder${s}`] = {
      angles: limbAngles(upperLocal, sign), weights: limbWeights(upperLocal, sign), dir: upperLocal,
    };
    joints[`elbow${s}`] = { angles: { flexion: angleBetween(upper, fore) * RAD } };
    joints[`wrist${s}`] = { angles: { flexion: angleBetween(fore, hand) * RAD } };

    const hp = L[P[`hip${s}`]], kn = L[P[`knee${s}`]], an = L[P[`ankle${s}`]];
    const thigh = norm(sub(kn, hp));
    const shin = norm(sub(an, kn));
    const foot = norm(sub(L[P[`toe${s}`]], L[P[`heel${s}`]]));
    const thighLocal = toLocal(F.pelvis, thigh);
    joints[`hip${s}`] = {
      angles: limbAngles(thighLocal, sign), weights: limbWeights(thighLocal, sign), dir: thighLocal,
    };
    joints[`knee${s}`] = { angles: { flexion: angleBetween(thigh, shin) * RAD } };
    // 0 = foot at a right angle to the shin; + = toes pulled up (dorsiflexion)
    const shinUp = { x: -shin.x, y: -shin.y, z: -shin.z };
    joints[`ankle${s}`] = { angles: { dorsiflexion: 90 - angleBetween(shinUp, foot) * RAD } };
  }
  return { frames: F, joints };
}

/** Bone lengths used to fit the 3D rig to the person's proportions. */
export function boneLengths(L) {
  const d = (a, b) => Math.hypot(L[a].x - L[b].x, L[a].y - L[b].y, L[a].z - L[b].z);
  const avg = (a, b) => (a + b) / 2;
  const hipMid = mid(L[P.hipL], L[P.hipR]);
  const shMid = mid(L[P.shoulderL], L[P.shoulderR]);
  return {
    upperArm: avg(d(P.shoulderL, P.elbowL), d(P.shoulderR, P.elbowR)),
    forearm: avg(d(P.elbowL, P.wristL), d(P.elbowR, P.wristR)),
    thigh: avg(d(P.hipL, P.kneeL), d(P.hipR, P.kneeR)),
    shin: avg(d(P.kneeL, P.ankleL), d(P.kneeR, P.ankleR)),
    shoulderWidth: d(P.shoulderL, P.shoulderR),
    hipWidth: d(P.hipL, P.hipR),
    spine: Math.hypot(shMid.x - hipMid.x, shMid.y - hipMid.y, shMid.z - hipMid.z),
  };
}
