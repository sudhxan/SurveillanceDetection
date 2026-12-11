import { test } from 'node:test';
import assert from 'node:assert/strict';
import { synthesizePose, BODY } from '../web/js/motion/synthetic-pose.js';
import { analyzePose, boneLengths } from '../web/js/motion/kinematics.js';

const near = (got, want, tol, label) =>
  assert.ok(Math.abs(got - want) <= tol, `${label}: got ${got.toFixed(2)}, want ${want} ±${tol}`);

const measure = (params) => analyzePose(synthesizePose(params).world).joints;

test('elbow and knee flexion round-trip exactly', () => {
  for (const deg of [0, 30, 60, 90, 120, 145]) {
    const j = measure({ elbowL: deg, elbowR: deg / 2, kneeL: deg, kneeR: deg / 3 });
    near(j.elbowL.angles.flexion, deg, 0.5, `elbowL ${deg}`);
    near(j.elbowR.angles.flexion, deg / 2, 0.5, `elbowR ${deg / 2}`);
    near(j.kneeL.angles.flexion, deg, 0.5, `kneeL ${deg}`);
    near(j.kneeR.angles.flexion, deg / 3, 0.5, `kneeR ${deg / 3}`);
  }
});

test('shoulder elevation separates forward (flexion) and sideways (abduction)', () => {
  const fwd = measure({ shoulderFlexR: 70, shoulderAbdR: 0 }).shoulderR.angles;
  near(fwd.elevation, 70, 0.5, 'forward elevation');
  near(fwd.flexion, 70, 0.5, 'forward flexion');
  near(fwd.abduction, 0, 0.5, 'forward abduction');

  const side = measure({ shoulderAbdL: 60, shoulderFlexL: 0 }).shoulderL.angles;
  near(side.elevation, 60, 0.5, 'side elevation');
  near(side.abduction, 60, 0.5, 'side abduction');
  near(side.plane, 90, 0.5, 'side plane');
});

test('hip flexion, abduction and ankle dorsiflexion', () => {
  const j = measure({ hipFlexL: 80, kneeL: 90, ankleL: 15, hipAbdR: 30, hipFlexR: 0 });
  near(j.hipL.angles.flexion, 80, 0.5, 'hipL flexion');
  near(j.kneeL.angles.flexion, 90, 0.5, 'kneeL');
  near(j.ankleL.angles.dorsiflexion, 15, 0.5, 'ankleL dorsiflexion');
  near(j.hipR.angles.abduction, 30, 0.5, 'hipR abduction');
});

test('head yaw, pitch and roll are measured relative to the chest', () => {
  const j = measure({ headYaw: 40, headPitch: -20, headRoll: 15 });
  near(j.neck.angles.yaw, 40, 1, 'yaw');
  near(j.neck.angles.pitch, -20, 1, 'pitch');
  near(j.neck.angles.roll, 15, 1, 'roll');
  // Head following a twisted chest is not a head turn.
  const t = measure({ twist: 30 });
  near(t.neck.angles.yaw, 0, 1, 'yaw with twisted chest');
});

test('trunk lean, side lean and twist', () => {
  const j = measure({ lean: 30, side: 10, twist: 25 });
  near(j.trunk.angles.lean, 30, 0.5, 'lean');
  near(j.trunk.angles.side, 10, 0.5, 'side');
  near(j.trunk.angles.twist, 25, 0.5, 'twist');
});

test('angles do not change when the whole body turns to face elsewhere', () => {
  const pose = { elbowL: 45, shoulderFlexR: 60, kneeR: 40, headYaw: 20, hipAbdL: 20 };
  const a = measure(pose);
  const b = measure({ ...pose, bodyYaw: 70 });
  for (const id of Object.keys(a)) {
    for (const k of Object.keys(a[id].angles)) {
      near(b[id].angles[k], a[id].angles[k], 0.5, `${id}.${k}`);
    }
  }
});

test('planar shoulder angles are flagged unreliable where they are undefined', () => {
  const sideways = analyzePose(synthesizePose({ shoulderAbdL: 90 }).world).joints.shoulderL;
  assert.ok(sideways.weights.flexion < 0.35, 'flexion undefined with arm straight sideways');
  assert.ok(sideways.weights.abduction > 0.9);
  const overheadFwd = analyzePose(synthesizePose({ shoulderFlexR: 150 }).world).joints.shoulderR;
  assert.ok(overheadFwd.weights.abduction < 0.35, 'abduction undefined with arm overhead in front');
});

test('bone lengths match the generating skeleton', () => {
  const b = boneLengths(synthesizePose({ elbowL: 70, kneeR: 50 }).world);
  near(b.upperArm, BODY.upperArm, 1e-6, 'upper arm');
  near(b.forearm, BODY.forearm, 1e-6, 'forearm');
  near(b.thigh, BODY.thigh, 1e-6, 'thigh');
  near(b.shin, BODY.shin, 1e-6, 'shin');
  near(b.shoulderWidth, BODY.shoulderHalf * 2, 1e-6, 'shoulders');
});
