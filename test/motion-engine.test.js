import { test } from 'node:test';
import assert from 'node:assert/strict';
import { play, ramp, movementEvents, gestureEvents } from './helpers.js';
import { HAND_PRESETS, synthesizePerson, BODY } from '../web/js/motion/synthetic-pose.js';
import { PoseTracker } from '../web/js/motion/motion-engine.js';
import { analyzeHand } from '../web/js/motion/hand-analysis.js';
import { Choreography } from '../web/js/motion/choreography.js';

const movingIds = (state) => Object.values(state.joints).filter((j) => j.moving).map((j) => j.id);

test('an elbow curl is attributed to the elbow alone, with its range of motion', () => {
  const { frames, events } = play((t) => ({ elbowR: ramp(t, 1, 1.8, 10, 120) }), { duration: 3.5 });
  const during = frames.filter((f) => f.t > 1.3 && f.t < 1.6);
  for (const f of during) {
    assert.equal(f.state.dominant, 'elbowR', `dominant at ${f.t.toFixed(2)}`);
    assert.equal(f.state.joints.elbowR.verb, 'bending');
    assert.deepEqual(movingIds(f.state), ['elbowR'], 'no other joint moving');
  }
  const ev = movementEvents(events, 'elbowR');
  assert.equal(ev.length, 1, JSON.stringify(ev));
  assert.match(ev[0].text, /^Right elbow bent/);
  assert.ok(Math.abs(ev[0].from - 10) <= 6, `from ${ev[0].from}`);
  assert.ok(Math.abs(ev[0].to - 120) <= 3, `to ${ev[0].to}`);
  assert.equal(movementEvents(events).length, 1, 'no movement reported for other joints');
});

test('the live elbow angle tracks the true angle closely while moving', () => {
  const truth = (t) => ramp(t, 0.5, 1.5, 20, 110);
  const { frames } = play((t) => ({ elbowL: truth(t) }), { duration: 2 });
  for (const f of frames.filter((x) => x.t > 0.3)) {
    const err = Math.abs(f.state.joints.elbowL.angles.flexion - truth(f.t));
    assert.ok(err < 9, `error ${err.toFixed(1)}° at ${f.t.toFixed(2)}s`);
  }
});

test('a still body with realistic landmark jitter reports no motion', () => {
  for (const seed of [1, 2, 3, 4]) {
    const { frames, events } = play(() => ({}), { duration: 6, noise: 0.006, seed });
    assert.deepEqual(movementEvents(events), [], `seed ${seed}: ${JSON.stringify(movementEvents(events))}`);
    assert.deepEqual(gestureEvents(events), [], `seed ${seed}: gestures`);
    const late = frames.filter((f) => f.t > 1);
    assert.ok(late.every((f) => f.state.dominant === null), `seed ${seed}: something marked moving`);
  }
});

test('motion is still detected through landmark jitter', () => {
  const { events } = play((t) => ({ shoulderFlexL: ramp(t, 1, 2, 5, 120) }), { duration: 3.5, noise: 0.006 });
  const ev = movementEvents(events, 'shoulderL');
  assert.equal(ev.length, 1, JSON.stringify(movementEvents(events)));
  assert.match(ev[0].text, /^Left shoulder raised/);
});

test('turning the whole body in place is not body-part motion', () => {
  const { frames, events } = play((t) => ({ bodyYaw: ramp(t, 0.5, 1.5, 0, 70) }), { duration: 2.5 });
  assert.deepEqual(movementEvents(events), []);
  assert.ok(frames.every((f) => f.state.dominant === null));
});

test('head turns, knee bends and torso lean get the right verbs', () => {
  const head = play((t) => ({ headYaw: ramp(t, 0.5, 1.3, 0, 45) }), { duration: 2.2 });
  assert.match(movementEvents(head.events, 'neck')[0]?.text ?? '', /^Head turned left 0° → 45°/);

  const knee = play((t) => ({ kneeR: ramp(t, 0.5, 1.3, 2, 95), hipFlexR: ramp(t, 0.5, 1.3, 0, 60) }), { duration: 2.2 });
  assert.match(movementEvents(knee.events, 'kneeR')[0]?.text ?? '', /^Right knee bent/);
  assert.match(movementEvents(knee.events, 'hipR')[0]?.text ?? '', /^Right hip lifted/);

  const lean = play((t) => ({ side: ramp(t, 0.5, 1.5, 0, -20) }), { duration: 2.4 });
  assert.match(movementEvents(lean.events, 'trunk')[0]?.text ?? '', /^Torso leaned right/);
});

test('gestures: wave, squat, T-pose, nod and clap are recognized in the demo', () => {
  const ch = new Choreography();
  const { events } = play((t) => ch.sample(t), { duration: ch.total });
  const names = new Set(gestureEvents(events).map((e) => e.text));
  for (const want of ['Right hand waving', 'Squat', 'T-pose', 'Nodding', 'Clap', 'Head turned left',
    'Left knee lift', 'Right hand: Thumbs up', 'Right hand: Victory', 'Leaning left']) {
    assert.ok(names.has(want), `missing gesture "${want}" in ${[...names].join(', ')}`);
  }
});

test('hand shapes are classified from finger articulation', () => {
  const cases = { open: 'open', fist: 'fist', point: 'point', victory: 'victory' };
  for (const [preset, want] of Object.entries(cases)) {
    const p = synthesizePerson({ elbowR: 90 }, { R: HAND_PRESETS[preset] });
    assert.equal(analyzeHand(p.hands.R.world).shape, want, preset);
  }
  const up = synthesizePerson({ elbowR: 90 }, { R: HAND_PRESETS.thumbsUp });
  assert.equal(analyzeHand(up.hands.R.world).shape, 'thumbsUp');
  const down = synthesizePerson({ elbowR: 8 }, { R: HAND_PRESETS.thumbsUp });
  assert.equal(analyzeHand(down.hands.R.world).shape, 'thumbsDown', 'thumb pointing down with arm hanging');
});

test('body proportions are calibrated from the landmarks', () => {
  const { frames } = play(() => ({ elbowL: 30 }), { duration: 2 });
  const p = frames.at(-1).state.proportions;
  assert.ok(p, 'proportions available after calibration');
  assert.ok(Math.abs(p.upperArm - BODY.upperArm) < 0.005);
  assert.ok(Math.abs(p.thigh - BODY.thigh) < 0.005);
});

test('two people keep stable ids even when detections arrive in swapped order', () => {
  const tracker = new PoseTracker();
  const a = synthesizePerson({ offsetX: -0.25, elbowL: 20 });
  const b = synthesizePerson({ offsetX: 0.25, elbowL: 100 });
  tracker.update({ t: 0, people: [a, b] });
  const { tracks } = tracker.update({ t: 1 / 30, people: [b, a] });
  const byId = Object.fromEntries(tracks.map((s) => [s.id, s.joints.elbowL.angles.flexion]));
  assert.ok(Math.abs(byId[1] - 20) < 2, `person 1 elbow ${byId[1]}`);
  assert.ok(Math.abs(byId[2] - 100) < 2, `person 2 elbow ${byId[2]}`);
});

test('a person who leaves view is dropped with an event', () => {
  const tracker = new PoseTracker({ lostAfter: 0.5 });
  tracker.update({ t: 0, people: [synthesizePerson()] });
  const { tracks, events } = tracker.update({ t: 1, people: [] });
  assert.equal(tracks.length, 0);
  assert.ok(events.some((e) => e.text === 'Person 1 left view'));
});
