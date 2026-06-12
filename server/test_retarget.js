// test_retarget.js — validates landmark->rig retargeting with known poses.
// Run: node server/test_retarget.js
import * as THREE from 'three';
import { Human } from '../web/js/human.js';

// Build a 33-slot landmark array in MediaPipe world convention (y DOWN),
// then map to scene axes exactly as posecam.js does: (x, -y, -z).
function mp(slots) {
  const pts = Array.from({ length: 33 }, () => new THREE.Vector3());
  for (const [i, [x, y, z]] of Object.entries(slots)) pts[i].set(x, -y, -z);
  return pts;
}

const T_POSE = mp({
  0: [0, -0.72, 0],                       // nose
  11: [0.18, -0.5, 0], 12: [-0.18, -0.5, 0],   // shoulders (L,R)
  13: [0.5, -0.5, 0], 14: [-0.5, -0.5, 0],     // elbows: arms straight out
  15: [0.8, -0.5, 0], 16: [-0.8, -0.5, 0],     // wrists
  23: [0.09, 0, 0], 24: [-0.09, 0, 0],         // hips
  25: [0.09, 0.45, 0], 26: [-0.09, 0.45, 0],   // knees (down)
  27: [0.09, 0.85, 0], 28: [-0.09, 0.85, 0],   // ankles
});

const SQUAT = mp({
  0: [0, -0.6, 0],
  11: [0.18, -0.4, 0], 12: [-0.18, -0.4, 0],
  13: [0.3, -0.2, 0.2], 14: [-0.3, -0.2, 0.2],
  15: [0.35, 0, 0.4], 16: [-0.35, 0, 0.4],
  23: [0.09, 0, 0], 24: [-0.09, 0, 0],
  25: [0.2, 0.2, -0.35], 26: [-0.2, 0.2, -0.35], // knees forward (scene +z) and out
  27: [0.2, 0.5, -0.3], 28: [-0.2, 0.5, -0.3],
});

function worldDir(human, pivot) {
  // direction the segment hangs in world space = pivot world quaternion * (0,-1,0)
  human.root.updateMatrixWorld(true);
  const q = pivot.getWorldQuaternion(new THREE.Quaternion());
  return new THREE.Vector3(0, -1, 0).applyQuaternion(q);
}

function approx(v, [x, y, z], tol, label) {
  const ok = Math.abs(v.x - x) < tol && Math.abs(v.y - y) < tol && Math.abs(v.z - z) < tol;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}: got (${v.x.toFixed(2)}, ${v.y.toFixed(2)}, ${v.z.toFixed(2)}) want ~(${x}, ${y}, ${z})`);
  return ok;
}

function settle(h) {
  for (let i = 0; i < 120; i++) h.update(1 / 30, i / 30); // let slerps converge
}

let ok = true;
const h = new Human();
h.setMode('tracked');

// T-pose: arms horizontal (+x for subject-left arm), legs straight down
h.setExternalPose(T_POSE, 0.5);
settle(h);
ok &= approx(worldDir(h, h.armL), [1, 0, 0], 0.12, 'T-pose upper arm L horizontal +x');
ok &= approx(worldDir(h, h.armR), [-1, 0, 0], 0.12, 'T-pose upper arm R horizontal -x');
ok &= approx(worldDir(h, h.foreL), [1, 0, 0], 0.12, 'T-pose forearm L horizontal +x');
ok &= approx(worldDir(h, h.thighL), [0, -1, 0], 0.12, 'T-pose thigh L straight down');
ok &= approx(worldDir(h, h.shinR), [0, -1, 0], 0.12, 'T-pose shin R straight down');

// Squat: knees forward (+z in scene since mp z negated twice -> check), body lowered
h.setExternalPose(SQUAT, 0.5);
settle(h);
const thighDir = worldDir(h, h.thighL);
const kneesForward = thighDir.z > 0.3 && thighDir.y < -0.2;
console.log(`${kneesForward ? 'PASS' : 'FAIL'}  squat thigh L angles forward+down: (${thighDir.x.toFixed(2)}, ${thighDir.y.toFixed(2)}, ${thighDir.z.toFixed(2)})`);
ok &= kneesForward;
const lowered = h.body.position.y < -0.1;
console.log(`${lowered ? 'PASS' : 'FAIL'}  squat lowers body: body.y=${h.body.position.y.toFixed(3)}`);
ok &= lowered;

// Wave: subject-left wrist above elbow -> forearm L points up
const WAVE = mp({ ...Object.fromEntries(T_POSE.map((v, i) => [i, [v.x, -v.y, -v.z]])),
  13: [0.35, -0.55, 0], 15: [0.4, -0.85, 0] });
h.setExternalPose(WAVE, 0.5);
settle(h);
const foreDir = worldDir(h, h.foreL);
const waving = foreDir.y > 0.7;
console.log(`${waving ? 'PASS' : 'FAIL'}  wave: forearm L points up: (${foreDir.x.toFixed(2)}, ${foreDir.y.toFixed(2)}, ${foreDir.z.toFixed(2)})`);
ok &= waving;

process.exit(ok ? 0 : 1);
