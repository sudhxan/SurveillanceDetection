// main.js — scene orchestration: WebSocket -> DSP features -> 3D + HUD.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { gsap } from 'gsap';
import { buildHouse, buildCoverage } from './house.js';
import { Human } from './human.js';
import { RssiChart, SpectrumChart } from './charts.js';

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.getElementById('scene').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x06080d);
scene.fog = new THREE.Fog(0x06080d, 18, 42);

const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 200);

scene.add(new THREE.AmbientLight(0x2a4458, 1.1));
const key = new THREE.DirectionalLight(0x9fd8ff, 1.4);
key.position.set(6, 12, 4);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
scene.add(key);
const fill = new THREE.PointLight(0x3dffa6, 0.5, 25);
fill.position.set(2, 4, 7);
scene.add(fill);

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ---------- HUD refs ----------
const $ = (id) => document.getElementById(id);
const badge = $('state-badge');
const rssiChart = new RssiChart($('chart-rssi'));
const specChart = new SpectrumChart($('chart-spec'));

// ---------- load house, then go live ----------
const houseCfg = await (await fetch('/api/house')).json();
const house = buildHouse(houseCfg);
scene.add(house.group);

camera.position.set(houseCfg.width / 2 - 7, 8.5, houseCfg.depth + 7);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(houseCfg.width / 2, 0.8, houseCfg.depth / 2);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI / 2.05;

const human = new Human(); // RF-evidence figure (WiFi is the detector)
human.setPath(houseCfg.walkPath);
human.root.position.copy(house.mid).setY(0);
scene.add(human.root);

// RF coverage heatmap (physics-derived sensitivity of the current link)
const coverage = buildCoverage(houseCfg);
scene.add(coverage);

// Vision channel (optional ground-truth rig): pool of camera-tracked figures
const CAM_COLORS = [0x3dffa6, 0xffc34d, 0xff5d7a, 0xb98aff];
const camHumans = CAM_COLORS.map((color, i) => {
  const h = new Human({ color });
  h.anchor.set(houseCfg.laptop.at[0] - 1.2 + i * 0.9, 0, houseCfg.laptop.at[2] - 1.4);
  h.root.position.copy(h.anchor);
  scene.add(h.root);
  return h;
});
let poseCam = null;
let camOn = false;

const btnCam = document.getElementById('btn-cam');
const btnCov = document.getElementById('btn-cov');
btnCov.classList.add('on');
btnCov.onclick = () => {
  coverage.visible = !coverage.visible;
  btnCov.textContent = `RF COVERAGE: ${coverage.visible ? 'ON' : 'OFF'}`;
  btnCov.classList.toggle('on', coverage.visible);
};
btnCam.onclick = async () => {
  if (camOn) {
    poseCam.stop();
    camOn = false;
    for (const h of camHumans) h.setMode('hidden');
    document.getElementById('cam-preview').style.display = 'none';
    document.getElementById('v-people').textContent = 'cam off';
    btnCam.textContent = 'POSE CAM: OFF';
    btnCam.classList.remove('on');
    setPoseTag(false);
    return;
  }
  btnCam.textContent = 'POSE CAM: LOADING…';
  try {
    const { PoseCam } = await import('./posecam.js');
    poseCam = poseCam || new PoseCam(document.getElementById('cam-preview'));
    await poseCam.start();
    camOn = true;
    document.getElementById('cam-preview').style.display = 'block';
    btnCam.textContent = 'POSE CAM: ON';
    btnCam.classList.add('on');
    setPoseTag(true);
  } catch (e) {
    btnCam.textContent = 'POSE CAM: FAILED';
    console.error('pose cam failed:', e);
  }
};

// ---------- motion alert sound (Web Audio; armed by user gesture) ----------
let soundOn = false;
let audioCtx = null;
let lastBeepAt = 0;
const btnSound = document.getElementById('btn-sound');
btnSound.onclick = async () => {
  soundOn = !soundOn;
  if (soundOn) {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    await audioCtx.resume();
    beep(880, 0.1); // confirmation chirp
  }
  btnSound.textContent = `SOUND: ${soundOn ? 'ON' : 'OFF'}`;
  btnSound.classList.toggle('on', soundOn);
};

function beep(freq = 880, dur = 0.12, delay = 0) {
  if (!soundOn || !audioCtx) return;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = 'sine';
  osc.frequency.value = freq;
  osc.connect(gain).connect(audioCtx.destination);
  const t0 = audioCtx.currentTime + delay;
  gain.gain.setValueAtTime(0, t0);
  gain.gain.linearRampToValueAtTime(0.25, t0 + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

function motionAlert(state) {
  const now = performance.now();
  if (now - lastBeepAt < 1500) return; // don't machine-gun on state flapping
  lastBeepAt = now;
  if (state === 'motion') beep(880, 0.14);
  else if (state === 'walking') { beep(660, 0.12); beep(660, 0.12, 0.18); }
}

function setPoseTag(measured) {
  const tag = document.getElementById('tag-pose');
  const desc = document.getElementById('tag-pose-desc');
  if (measured) {
    tag.textContent = 'MEASURED';
    tag.className = 'tag measured';
    desc.textContent = 'pose — vision channel (local, in-browser): measured joints, the ground-truth rig for training a CSI→pose model';
  } else {
    tag.textContent = 'INFERRED';
    tag.className = 'tag inferred';
    desc.textContent = 'body position & pose — a reconstruction consistent with the detected state, not a measurement';
  }
}

// ripple pool: expanding rings emitted on motion energy
const ripples = [];
const rippleGeo = new THREE.RingGeometry(0.96, 1, 48);
function emitRipple(x, z, color = 0x46d8ff) {
  const m = new THREE.Mesh(rippleGeo, new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, 0.03, z);
  m.scale.setScalar(0.2);
  scene.add(m);
  ripples.push(m);
  gsap.to(m.scale, { x: 2.6, y: 2.6, z: 2.6, duration: 1.6, ease: 'power2.out' });
  gsap.to(m.material, { opacity: 0, duration: 1.6, ease: 'power2.out',
    onComplete: () => { scene.remove(m); m.material.dispose(); ripples.splice(ripples.indexOf(m), 1); } });
}

// ---------- websocket ----------
let latest = null;
let lastState = '';
let lastSampleInfo = { rssi: NaN, noise: NaN };

function connect() {
  const ws = new WebSocket(`ws://${location.host}/ws`);
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type !== 'frame') return;
    latest = msg;
    if (msg.samples.length) {
      rssiChart.push(msg.samples);
      lastSampleInfo = msg.samples[msg.samples.length - 1];
    }
    if (msg.features.spectrum) specChart.push(msg.features.spectrum);
    updateHud(msg);
  };
  ws.onopen = () => { $('conn-dot').classList.add('ok'); };
  ws.onclose = () => {
    $('conn-dot').classList.remove('ok');
    $('v-link').textContent = 'reconnecting…';
    setTimeout(connect, 1500);
  };
}
connect();

function updateHud(msg) {
  const f = msg.features;
  if (f.state !== lastState) {
    const wasQuiet = lastState === 'idle' || lastState === 'calibrating' || lastState === '';
    lastState = f.state;
    badge.textContent = f.state.toUpperCase();
    badge.className = `st-${f.state}`;
    gsap.fromTo(badge, { scale: 1.18 }, { scale: 1, duration: 0.45, ease: 'back.out(2)' });
    if (wasQuiet && (f.state === 'motion' || f.state === 'walking')) motionAlert(f.state);
  }
  $('v-motion').textContent = f.motionScore.toFixed(2) + '×';
  $('v-cadence').textContent = f.cadenceHz ? `${f.cadenceHz.toFixed(2)} steps/s` : '—';
  $('v-prom').textContent = f.gaitProminence.toFixed(1);
  $('v-rssi').textContent = Number.isFinite(lastSampleInfo.rssi)
    ? `${lastSampleInfo.rssi} / ${lastSampleInfo.noise} dBm` : '—';
  $('v-rtt').textContent = f.rttJitter ? `${f.rttJitter.toFixed(1)} ms σ` : '—';
  $('v-mode').textContent = f.csiActive ? 'CSI (ESP32)' : 'RSSI + RTT';
  $('v-nodes').textContent = f.csiNodes?.length
    ? f.csiNodes.map((n) => `${n.id}${n.live ? '●' : '○'}`).join(' ')
    : 'none';
  $('v-conf').textContent = `${Math.round(f.confidence * 100)}%`;
  $('conf-fill').style.width = `${Math.round(f.confidence * 100)}%`;
  if (msg.meta) {
    $('v-link').textContent =
      `${msg.meta.band} ch${msg.meta.channel} ${msg.meta.widthMHz}MHz — sampler ${msg.samplerAlive ? 'live' : 'DOWN'}`;
  }

  // drive the RF figure: WiFi evidence only. When the camera sees people,
  // the tracked figures take over and the RF reconstruction stands down.
  const camPeople = camOn && poseCam ? poseCam.poses.length : 0;
  if (camPeople > 0) human.setMode('hidden');
  else if (f.state === 'walking') human.setMode('walking', f.cadenceHz);
  else if (f.state === 'motion') human.setMode('motion');
  else human.setMode('hidden'); // idle/calibrating: no presence evidence to render
}

// ---------- animation loop ----------
const clock = new THREE.Clock();
let rippleAccum = 0;

renderer.setAnimationLoop(() => {
  const dt = Math.min(0.05, clock.getDelta());
  const t = clock.elapsedTime;
  controls.update();
  human.update(dt, t);

  // vision channel: assign detected people to the tracked-figure pool
  if (camOn && poseCam) {
    const poses = poseCam.poll(performance.now());
    for (let i = 0; i < camHumans.length; i++) {
      const h = camHumans[i];
      if (i < poses.length && poses[i].score > 0.3) {
        h.setMode('tracked');
        h.setExternalPose(poses[i].pts, poses[i].imageX);
      } else h.setMode('hidden');
    }
    document.getElementById('v-people').textContent =
      poses.length ? `${poses.length} tracked` : 'none in view';
  }
  for (const h of camHumans) h.update(dt, t);

  const f = latest?.features;
  if (f) {
    // Fresnel ellipsoid glow tracks motion energy
    const energy = Math.min(1, f.motionScore / 5);
    house.fresnelMat.opacity = 0.045 + energy * 0.12 + Math.sin(t * 2.2) * 0.012;
    house.fresnelMat.color.setHSL(0.55 - energy * 0.18, 0.95, 0.55 + energy * 0.1);

    // emit ripples proportional to motion energy at the disturbance site
    rippleAccum += dt * energy * 3;
    if (rippleAccum > 1 && f.motionScore > 1.8) {
      rippleAccum = 0;
      const src = human.root.visible ? human.root.position : house.mid;
      emitRipple(src.x, src.z, f.state === 'walking' ? 0x3dffa6 : 0xffc34d);
    }
  }

  rssiChart.draw();
  specChart.draw(f?.cadenceHz || 0);
  renderer.render(scene, camera);
});
