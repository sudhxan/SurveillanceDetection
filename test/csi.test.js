import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsiFrame, MAX_SUBCARRIERS } from '../server/csi.js';

const now = 1_700_000_000;

test('accepts a well-formed frame', () => {
  const f = parseCsiFrame(JSON.stringify({ t: now - 0.5, node: 'living-room', csi: [21.4, 19.8, 23.1] }), now);
  assert.deepEqual(f, { t: now - 0.5, node: 'living-room', csi: [21.4, 19.8, 23.1] });
});

test('rejects malformed or hostile input', () => {
  for (const bad of [
    'not json',
    '{"csi": "x"}',
    '{"csi": []}',
    '{"csi": [1, "2", 3]}',
    '{"csi": [1, null]}',
    JSON.stringify({ csi: Array(MAX_SUBCARRIERS + 1).fill(1) }),
    'null',
  ]) {
    assert.equal(parseCsiFrame(bad, now), null, bad.slice(0, 40));
  }
  assert.equal(parseCsiFrame(Buffer.alloc(20000, 32), now), null, 'oversized datagram');
});

test('sanitizes node ids and skewed timestamps', () => {
  const f = parseCsiFrame(JSON.stringify({ t: 5, node: '<script>', csi: [1, 2] }), now);
  assert.equal(f.node, 'node-1');
  assert.equal(f.t, now, 'device clock far from ours is replaced');
});
