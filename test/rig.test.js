// The 3D figure must reproduce measured poses: drive it with known synthetic
// poses (through the real engine) and check where its parts end up pointing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Human } from '../web/js/scene/human.js';
import { PoseTracker } from '../web/js/motion/motion-engine.js';
import { synthesizePerson, HAND_PRESETS } from '../web/js/motion/synthetic-pose.js';

/** Run a pose through the engine for a moment and settle the rig on it. */
function posed(params, hands) {
  const tracker = new PoseTracker();
  const h = new Human();
  h.setMode('tracked');
  for (let i = 0; i < 45; i++) {
    const { tracks } = tracker.update({ t: i / 30, people: [synthesizePerson(params, hands)] });
    h.setTrackedState(tracks[0]);
    h.update(1 / 30, i / 30);
  }
  h.root.updateMatrixWorld(true);
  return h;
}

/** Direction a segment hangs in world space (its local -Y). */
const hangDir = (obj) => new THREE.Vector3(0, -1, 0).applyQuaternion(obj.getWorldQuaternion(new THREE.Quaternion()));
const axis = (obj, x, y, z) => new THREE.Vector3(x, y, z).applyQuaternion(obj.getWorldQuaternion(new THREE.Quaternion()));

function near(v, [x, y, z], tol, label) {
  const ok = Math.abs(v.x - x) < tol && Math.abs(v.y - y) < tol && Math.abs(v.z - z) < tol;
  assert.ok(ok, `${label}: got (${v.x.toFixed(2)}, ${v.y.toFixed(2)}, ${v.z.toFixed(2)}) want ~(${x}, ${y}, ${z})`);
}

test('T-pose: arms horizontal, legs straight down', () => {
  const h = posed({ shoulderAbdL: 90, shoulderAbdR: 90, elbowL: 0, elbowR: 0 });
  near(hangDir(h.limbs.L.upper.pivot), [1, 0, 0], 0.1, 'left upper arm');
  near(hangDir(h.limbs.R.upper.pivot), [-1, 0, 0], 0.1, 'right upper arm');
  near(hangDir(h.limbs.L.fore.pivot), [1, 0, 0], 0.1, 'left forearm');
  near(hangDir(h.limbs.L.thigh.pivot), [0, -1, 0], 0.1, 'left thigh');
  near(hangDir(h.limbs.R.shin.pivot), [0, -1, 0], 0.1, 'right shin');
});

test('squat: thighs angle forward and the body is lowered onto the floor', () => {
  const h = posed({ hipFlexL: 85, hipFlexR: 85, kneeL: 100, kneeR: 100, ankleL: 25, ankleR: 25, lean: 25 });
  const thigh = hangDir(h.limbs.L.thigh.pivot);
  assert.ok(thigh.z > 0.8, `thigh forward: z=${thigh.z.toFixed(2)}`);
  assert.ok(h.body.position.y < -0.15, `body lowered: ${h.body.position.y.toFixed(3)}`);
  const sole = h.effector('footL');
  assert.ok(Math.abs(sole.y) < 0.04, `foot stays on the floor: y=${sole.y.toFixed(3)}`);
});

test('wave pose: forearm points up', () => {
  const h = posed({ shoulderAbdR: 85, shoulderRotR: 85, elbowR: 90 });
  const fore = hangDir(h.limbs.R.fore.pivot);
  assert.ok(fore.y > 0.9, `forearm up: (${fore.x.toFixed(2)}, ${fore.y.toFixed(2)}, ${fore.z.toFixed(2)})`);
});

test('head yaw turns the face toward the subject\'s left', () => {
  const h = posed({ headYaw: 45 });
  const face = axis(h.head, 0, 0, 1);
  near(face, [Math.sin(Math.PI / 4), 0, Math.cos(Math.PI / 4)], 0.08, 'face direction');
});

test('feet point forward and lift their toes with dorsiflexion', () => {
  const h = posed({ ankleL: 25 });
  const toe = axis(h.limbs.L.foot, 0, 0, 1);
  assert.ok(toe.z > 0.85 && toe.y > 0.3, `toe up: (${toe.x.toFixed(2)}, ${toe.y.toFixed(2)}, ${toe.z.toFixed(2)})`);
  const right = axis(h.limbs.R.foot, 0, 0, 1);
  near(right, [0, 0, 1], 0.08, 'neutral foot');
});

test('fingers curl into a fist and straighten for an open palm', () => {
  const fist = posed({ elbowR: 90 }, { R: HAND_PRESETS.fist });
  const open = posed({ elbowR: 90 }, { R: HAND_PRESETS.open });
  const curl = (h) => {
    const segs = h.limbs.R.fingers.index;
    return hangDir(segs[0].pivot).angleTo(hangDir(segs[2].pivot));
  };
  assert.ok(curl(fist) > 2, `fist index curl ${curl(fist).toFixed(2)} rad`);
  assert.ok(curl(open) < 0.2, `open index curl ${curl(open).toFixed(2)} rad`);
});

test('rig proportions adapt to the measured skeleton', () => {
  const h = posed({});
  assert.ok(Math.abs(h.limbs.L.upper.length - 0.28) < 0.01, `upper arm ${h.limbs.L.upper.length}`);
  assert.ok(Math.abs(h.limbs.L.thigh.length - 0.43) < 0.01, `thigh ${h.limbs.L.thigh.length}`);
});
