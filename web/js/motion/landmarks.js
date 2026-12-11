// landmarks.js: landmark indices and the body model shared by the motion
// engine, the 3D rig, the HUD and the synthetic pose generator.
//
// Coordinate convention used everywhere after a source hands over a frame
// ("scene frame"): meters, origin at the hip midpoint, +y up, and for a person
// facing the camera +x is the subject's LEFT and +z points toward the camera.
// MediaPipe world landmarks (x right, y down, z away) map to it as (x, -y, -z).

/** BlazePose 33-point topology. L/R are the subject's own left/right. */
export const P = Object.freeze({
  nose: 0,
  eyeInnerL: 1, eyeL: 2, eyeOuterL: 3,
  eyeInnerR: 4, eyeR: 5, eyeOuterR: 6,
  earL: 7, earR: 8,
  mouthL: 9, mouthR: 10,
  shoulderL: 11, shoulderR: 12,
  elbowL: 13, elbowR: 14,
  wristL: 15, wristR: 16,
  pinkyL: 17, pinkyR: 18,
  indexL: 19, indexR: 20,
  thumbL: 21, thumbR: 22,
  hipL: 23, hipR: 24,
  kneeL: 25, kneeR: 26,
  ankleL: 27, ankleR: 28,
  heelL: 29, heelR: 30,
  toeL: 31, toeR: 32,
});
export const POSE_COUNT = 33;

export const POSE_CONNECTIONS = Object.freeze([
  [P.earL, P.eyeL], [P.eyeL, P.nose], [P.nose, P.eyeR], [P.eyeR, P.earR], [P.mouthL, P.mouthR],
  [P.shoulderL, P.shoulderR], [P.shoulderL, P.hipL], [P.shoulderR, P.hipR], [P.hipL, P.hipR],
  [P.shoulderL, P.elbowL], [P.elbowL, P.wristL], [P.wristL, P.indexL], [P.wristL, P.pinkyL],
  [P.indexL, P.pinkyL], [P.wristL, P.thumbL],
  [P.shoulderR, P.elbowR], [P.elbowR, P.wristR], [P.wristR, P.indexR], [P.wristR, P.pinkyR],
  [P.indexR, P.pinkyR], [P.wristR, P.thumbR],
  [P.hipL, P.kneeL], [P.kneeL, P.ankleL], [P.ankleL, P.heelL], [P.heelL, P.toeL], [P.ankleL, P.toeL],
  [P.hipR, P.kneeR], [P.kneeR, P.ankleR], [P.ankleR, P.heelR], [P.heelR, P.toeR], [P.ankleR, P.toeR],
]);

/** MediaPipe hand 21-point topology. */
export const H = Object.freeze({
  wrist: 0,
  thumbCmc: 1, thumbMcp: 2, thumbIp: 3, thumbTip: 4,
  indexMcp: 5, indexPip: 6, indexDip: 7, indexTip: 8,
  middleMcp: 9, middlePip: 10, middleDip: 11, middleTip: 12,
  ringMcp: 13, ringPip: 14, ringDip: 15, ringTip: 16,
  pinkyMcp: 17, pinkyPip: 18, pinkyDip: 19, pinkyTip: 20,
});
export const HAND_COUNT = 21;

/** Finger chains: base landmark then the three joints/tip along the finger. */
export const FINGERS = Object.freeze([
  { id: 'thumb', label: 'Thumb', chain: [H.thumbCmc, H.thumbMcp, H.thumbIp, H.thumbTip] },
  { id: 'index', label: 'Index', chain: [H.indexMcp, H.indexPip, H.indexDip, H.indexTip] },
  { id: 'middle', label: 'Middle', chain: [H.middleMcp, H.middlePip, H.middleDip, H.middleTip] },
  { id: 'ring', label: 'Ring', chain: [H.ringMcp, H.ringPip, H.ringDip, H.ringTip] },
  { id: 'pinky', label: 'Pinky', chain: [H.pinkyMcp, H.pinkyPip, H.pinkyDip, H.pinkyTip] },
]);

export const HAND_CONNECTIONS = Object.freeze([
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
]);

/** Sides, with the sign of the subject's outward lateral axis (+x = left). */
export const SIDES = Object.freeze([
  { id: 'L', name: 'Left', sign: 1 },
  { id: 'R', name: 'Right', sign: -1 },
]);

/**
 * The joints the engine reports on. `segment` is the body segment the joint
 * rotates (used by the rig and the HUD body map to light up the right part).
 */
export const JOINTS = Object.freeze([
  { id: 'neck', type: 'neck', label: 'Head', side: null, segment: 'head',
    landmarks: [P.earL, P.earR, P.eyeL, P.eyeR, P.shoulderL, P.shoulderR] },
  { id: 'trunk', type: 'trunk', label: 'Torso', side: null, segment: 'chest',
    landmarks: [P.shoulderL, P.shoulderR, P.hipL, P.hipR] },
  ...['L', 'R'].flatMap((s) => {
    const name = s === 'L' ? 'Left' : 'Right';
    const k = (n) => P[n + s];
    return [
      { id: `shoulder${s}`, type: 'shoulder', label: `${name} shoulder`, side: s, segment: `upperArm${s}`,
        landmarks: [k('shoulder'), k('elbow'), P.shoulderL, P.shoulderR, P.hipL, P.hipR] },
      { id: `elbow${s}`, type: 'elbow', label: `${name} elbow`, side: s, segment: `forearm${s}`,
        landmarks: [k('shoulder'), k('elbow'), k('wrist')] },
      { id: `wrist${s}`, type: 'wrist', label: `${name} wrist`, side: s, segment: `hand${s}`,
        landmarks: [k('elbow'), k('wrist'), k('index'), k('pinky')] },
      { id: `hip${s}`, type: 'hip', label: `${name} hip`, side: s, segment: `thigh${s}`,
        landmarks: [k('hip'), k('knee'), P.hipL, P.hipR, P.shoulderL, P.shoulderR] },
      { id: `knee${s}`, type: 'knee', label: `${name} knee`, side: s, segment: `shin${s}`,
        landmarks: [k('hip'), k('knee'), k('ankle')] },
      { id: `ankle${s}`, type: 'ankle', label: `${name} ankle`, side: s, segment: `foot${s}`,
        landmarks: [k('knee'), k('ankle'), k('heel'), k('toe')] },
    ];
  }),
]);

export const JOINT_BY_ID = Object.freeze(Object.fromEntries(JOINTS.map((j) => [j.id, j])));

/** Every rig/body-map segment, and the joint whose activity colors it. */
export const SEGMENT_JOINT = Object.freeze(
  Object.fromEntries(JOINTS.map((j) => [j.segment, j.id])),
);
