// app.js: wires the pieces together.
//
//   RF feed (WebSocket) ──> RF HUD, charts, RF evidence figure, ripples
//   pose source (camera | demo) ──> PoseTracker (motion engine)
//        ──> per-person 3D figures + motion FX, body panel, activity log
//
// URL options: ?demo=1 starts the simulation, ?view=body starts close up,
// ?model=lite|full|heavy picks the camera pose model.

import { Object3D } from 'three';
import { Stage } from './scene/stage.js';
import { buildHouse, buildCoverage, setHouseFade } from './scene/house.js';
import { Human } from './scene/human.js';
import { BodyFx } from './scene/body-fx.js';
import { Ripples } from './scene/ripples.js';
import { PoseTracker } from './motion/motion-engine.js';
import { RfFeed } from './net/feed.js';
import { RfHud } from './ui/rf-hud.js';
import { RssiChart, SpectrumChart } from './ui/charts.js';
import { BodyPanel } from './ui/body-panel.js';
import { Timeline } from './ui/timeline.js';
import { PreviewOverlay } from './ui/preview.js';
import { Alerts } from './ui/alerts.js';
import { $, toast, throttle } from './ui/dom.js';
import { COLORS, PERSON_COLORS } from './core/palette.js';

const params = new URLSearchParams(location.search);

// ---------------- world ----------------
const stage = new Stage($('scene'), $('labels'));
let houseCfg;
try {
  houseCfg = await (await fetch('/api/house')).json();
} catch (err) {
  toast('Could not load the floor plan from the server', { warn: true, ms: 8000 });
  throw err;
}
const house = buildHouse(houseCfg);
stage.scene.add(house.group);
stage.setHouse(houseCfg);
const coverage = buildCoverage(houseCfg);
stage.scene.add(coverage);
const ripples = new Ripples(stage.scene);

// RF evidence figure: a reconstruction driven by the WiFi detector.
const rfHuman = new Human({ color: COLORS.cyan });
rfHuman.setPath(houseCfg.walkPath);
rfHuman.root.position.copy(house.mid).setY(0);
stage.scene.add(rfHuman.root);

// One figure per tracked person, standing in front of the receiver/camera.
const pool = PERSON_COLORS.map((color, i) => {
  const human = new Human({ color });
  human.anchor.set(houseCfg.laptop.at[0] - 1.35 + i * 0.9, 0, houseCfg.laptop.at[2] - 1.5);
  human.root.position.copy(human.anchor);
  stage.scene.add(human.root);
  return { human, fx: new BodyFx(human, stage.scene), color, trackId: null };
});

// Where the body camera waits when nobody is tracked yet.
const standIn = new Object3D();
standIn.position.copy(pool[0].human.anchor).setY(0.95);
stage.scene.add(standIn);

// ---------------- state ----------------
const state = {
  source: null,
  tracker: new PoseTracker({ maxTracks: pool.length }),
  tracks: [],
  selectedId: null,
  rf: null,
  houseFade: 0,
  options: { trails: true, angles: true, skeleton: false, hands: false, coverage: true, sound: false },
};

// ---------------- UI ----------------
const rfHud = new RfHud();
const rssiChart = new RssiChart($('chart-rssi'));
const specChart = new SpectrumChart($('chart-spec'));
const timeline = new Timeline();
const alerts = new Alerts();
const preview = new PreviewOverlay($('cam-video'), $('cam-overlay'));
const bodyPanel = new BodyPanel({
  onSelectPerson: (id) => { state.selectedId = id; },
});
bodyPanel.setSource(null);

const setPressed = (action, on) => {
  for (const b of document.querySelectorAll(`.tool[data-action="${action}"]`)) b.setAttribute('aria-pressed', String(on));
};
const setBusy = (action, on) => {
  for (const b of document.querySelectorAll(`.tool[data-action="${action}"]`)) b.classList.toggle('busy', on);
};

const ACTIONS = {
  camera: () => toggleSource('camera'),
  demo: () => toggleSource('demo'),
  hands: () => setHands(!state.options.hands),
  view: () => setView(stage.view === 'body' ? 'house' : 'body'),
  skeleton: () => setOption('skeleton', !state.options.skeleton),
  trails: () => setOption('trails', !state.options.trails),
  angles: () => setOption('angles', !state.options.angles),
  coverage: () => {
    setOption('coverage', !state.options.coverage);
    coverage.visible = state.options.coverage;
  },
  sound: async () => {
    setOption('sound', !state.options.sound);
    await alerts.setEnabled(state.options.sound);
  },
  info: () => $('info').showModal(),
};

for (const b of document.querySelectorAll('[data-action]')) b.addEventListener('click', () => ACTIONS[b.dataset.action]?.());
$('btn-info').onclick = ACTIONS.info;
$('info').addEventListener('click', (e) => {
  if (e.target === $('info') || e.target.closest('[data-close]')) $('info').close();
});

const KEYS = { c: 'camera', d: 'demo', h: 'hands', v: 'view', s: 'skeleton', t: 'trails', a: 'angles', r: 'coverage', m: 'sound', i: 'info' };
addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest?.('input, textarea')) return;
  const action = KEYS[e.key.toLowerCase()];
  if (action) { e.preventDefault(); ACTIONS[action](); }
});

function setOption(key, on) {
  state.options[key] = on;
  setPressed(key, on);
  for (const slot of pool) slot.fx.setOptions({ trails: state.options.trails, labels: state.options.angles, skeleton: state.options.skeleton });
}

function setView(view) {
  stage.setView(view);
  setPressed('view', view === 'body');
}

async function setHands(on) {
  state.options.hands = on;
  setPressed('hands', on);
  if (state.source?.kind === 'camera') {
    setBusy('hands', true);
    try {
      await state.source.setHands(on);
      if (on) toast('Finger tracking on');
    } catch (err) {
      console.error(err);
      toast('Could not load the hand model', { warn: true });
      state.options.hands = false;
      setPressed('hands', false);
    } finally {
      setBusy('hands', false);
    }
  }
}

// ---------------- pose sources ----------------
async function toggleSource(kind) {
  const was = state.source?.kind;
  stopSource();
  if (was === kind) return;
  setBusy(kind, true);
  try {
    let src;
    if (kind === 'camera') {
      const { CameraSource } = await import('./sources/camera-source.js');
      src = new CameraSource($('cam-video'), { model: params.get('model') ?? 'full' });
      await src.setHands(state.options.hands);
      toast('Loading the pose model…', { ms: 4000 });
      await src.start();
      $('preview').hidden = false;
    } else {
      const { DemoSource } = await import('./sources/demo-source.js');
      src = new DemoSource();
      await src.start();
      if (!state.options.hands) await setHands(true); // fingers are free in simulation
    }
    state.source = src;
    state.tracker.reset();
    setPressed(kind, true);
    bodyPanel.setSource(kind, src.label);
    rfHud.setBodySource(kind);
    timeline.add({ type: 'system', text: kind === 'camera' ? 'Camera body tracking started' : 'Simulated demo started' });
    if (stage.view !== 'body') setView('body');
  } catch (err) {
    console.error(`${kind} source failed:`, err);
    const reason = err?.name === 'NotAllowedError' ? 'camera permission was denied'
      : err?.name === 'NotFoundError' ? 'no camera was found' : 'see the browser console for details';
    toast(`Could not start the ${kind === 'camera' ? 'camera' : 'demo'}: ${reason}`, { warn: true, ms: 6000 });
  } finally {
    setBusy(kind, false);
  }
}

function stopSource() {
  if (!state.source) return;
  const kind = state.source.kind;
  state.source.stop();
  state.source = null;
  state.tracks = [];
  state.tracker.reset();
  for (const slot of pool) slot.trackId = null;
  setPressed(kind, false);
  $('preview').hidden = true;
  preview.clear();
  bodyPanel.setSource(null);
  rfHud.setBodySource(null);
  timeline.add({ type: 'system', text: kind === 'camera' ? 'Camera stopped' : 'Demo stopped' });
}

/** Keep each tracked person on the same figure (and color) while visible. */
function assignFigures(tracks) {
  const live = new Set(tracks.map((t) => t.id));
  for (const slot of pool) if (slot.trackId !== null && !live.has(slot.trackId)) slot.trackId = null;
  for (const t of tracks) {
    if (pool.some((s) => s.trackId === t.id)) continue;
    const free = pool.find((s) => s.trackId === null);
    if (free) free.trackId = t.id;
  }
  if (!live.has(state.selectedId)) state.selectedId = tracks[0]?.id ?? null;
}

const colorsById = () => Object.fromEntries(pool.filter((s) => s.trackId !== null).map((s) => [s.trackId, s.color]));

function logEngineEvent(e) {
  const who = state.tracks.length > 1 || (e.trackId && e.trackId !== state.selectedId) ? `P${e.trackId}` : undefined;
  timeline.add({ type: e.type, text: e.text, detail: e.detail, who: e.type === 'system' ? undefined : who });
  if (e.type === 'gesture') alerts.gesture();
}

// ---------------- RF feed ----------------
const RF_TEXT = { idle: 'Room quiet', motion: 'Motion detected in the room', walking: 'Someone walking' };
new RfFeed({
  onStatus: (ok) => rfHud.setConnected(ok),
  onFrame: (msg) => {
    state.rf = msg;
    if (msg.samples.length) rssiChart.push(msg.samples);
    if (msg.features.spectrum) specChart.push(msg.features.spectrum);
    const prev = rfHud.lastState;
    const changed = rfHud.update(msg);
    if (changed && RF_TEXT[changed]) {
      const cadence = changed === 'walking' && msg.features.cadenceHz ? `${msg.features.cadenceHz.toFixed(2)} steps/s` : '';
      timeline.add({ type: 'rf', text: RF_TEXT[changed], detail: [cadence, msg.simulated ? 'simulated' : ''].filter(Boolean).join(' · ') });
      if ((prev === 'idle' || prev === 'calibrating' || !prev) && (changed === 'motion' || changed === 'walking')) alerts.rf(changed);
    }
  },
});

// ---------------- frame loop ----------------
const updatePanel = throttle(() => bodyPanel.update(state.tracks, state.selectedId, colorsById()), 80);
let last = performance.now();
let rippleAccum = 0;

stage.renderer.setAnimationLoop(() => {
  const now = performance.now();
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const t = now / 1000;

  // 1. measured (or simulated) body landmarks -> motion engine
  const frame = state.source?.poll(now);
  if (frame) {
    if (!state.options.hands) for (const p of frame.people) p.hands = {};
    const { tracks, events } = state.tracker.update(frame);
    state.tracks = tracks;
    assignFigures(tracks);
    for (const e of events) logEngineEvent(e);
    if (state.source?.kind === 'camera') preview.draw(tracks, colorsById());
  }

  // 2. tracked figures
  const byId = new Map(state.tracks.map((s) => [s.id, s]));
  for (const slot of pool) {
    const s = slot.trackId !== null ? byId.get(slot.trackId) : null;
    if (s) {
      slot.human.setMode('tracked');
      slot.human.setTrackedState(s);
      slot.human.setHeat(s.segmentActivity);
    } else {
      slot.human.setMode('hidden');
      slot.human.setHeat({});
    }
    slot.human.update(dt, t);
    slot.fx.update(dt, s, { showLabels: stage.view === 'body' });
  }

  // 3. RF evidence figure (stands down while people are tracked)
  const f = state.rf?.features;
  if (state.tracks.length) rfHuman.setMode('hidden');
  else if (f?.state === 'walking') rfHuman.setMode('walking', f.cadenceHz);
  else if (f?.state === 'motion') rfHuman.setMode('motion');
  else rfHuman.setMode('hidden');
  rfHuman.update(dt, t);

  if (f) {
    const energy = Math.min(1, f.motionScore / 5);
    house.fresnelMat.opacity = (0.045 + energy * 0.12 + Math.sin(t * 2.2) * 0.012) * (1 - 0.7 * state.houseFade);
    house.fresnelMat.color.setHSL(0.55 - energy * 0.18, 0.95, 0.55 + energy * 0.1);
    rippleAccum += dt * energy * 3;
    if (rippleAccum > 1 && f.motionScore > 1.8) {
      rippleAccum = 0;
      const src = rfHuman.root.visible ? rfHuman.root.position : house.mid;
      ripples.emit(src.x, src.z, f.state === 'walking' ? COLORS.green : COLORS.amber);
    }
  }
  ripples.update(dt);

  // 4. camera: follow the selected person, else the RF figure, else wait
  //    where a tracked person will appear (in front of the receiver/camera)
  const focus = pool.find((s) => s.trackId === state.selectedId && s.trackId !== null)?.human
    ?? (rfHuman.root.visible && !state.source ? rfHuman : null);
  stage.setSubject(focus ? focus.pelvis : standIn);
  const fadeTarget = stage.view === 'body' ? 1 : 0;
  if (Math.abs(state.houseFade - fadeTarget) > 0.001) {
    state.houseFade += (fadeTarget - state.houseFade) * Math.min(1, dt * 4);
    const a = state.houseFade;
    setHouseFade(a);
    for (const label of house.labels) {
      label.material.opacity = 1 - a;
      label.visible = a < 0.97;
    }
    coverage.material.opacity = 0.85 * (1 - 0.75 * a);
  }
  stage.update(dt);

  updatePanel();
  rssiChart.draw();
  specChart.draw(f?.cadenceHz || 0);
  stage.render();
});

// ---------------- startup options ----------------
if (params.get('view') === 'body') setView('body');
if (params.get('demo') === '1') toggleSource('demo');
