// server.js: WiFi sensing backend.
//
// Pipelines -> SensingEngine -> WebSocket broadcast (8 Hz) to the 3D frontend:
//   - Swift CoreWLAN sampler: RSSI / noise / PHY rate at ~20 Hz (macOS)
//   - gateway ping: RTT jitter at 5 Hz
//   - optional ESP32 CSI frames on UDP :5566
//   - or, with --simulate / SIMULATE=1, a labelled synthetic channel
//
// It also serves the web app and its libraries (three.js, MediaPipe) from
// node_modules, so the page needs no CDN and versions always match.

import express from 'express';
import { WebSocketServer } from 'ws';
import { spawn, execSync } from 'child_process';
import dgram from 'dgram';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { readFileSync, existsSync } from 'fs';
import { SensingEngine } from './dsp.js';
import { parseCsiFrame } from './csi.js';
import { startSimulator, SIM_META } from './simulator.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.PORT) || 8777;
const HOST = process.env.HOST || '127.0.0.1';
const CSI_PORT = Number(process.env.CSI_PORT) || 5566;
const SIMULATE = process.argv.includes('--simulate') || process.env.SIMULATE === '1';
const IS_MAC = process.platform === 'darwin';

const engine = new SensingEngine();
let meta = null;
let samplerAlive = false;
const recentForClients = []; // small rolling buffer pushed with each WS frame

function onSample(msg) {
  samplerAlive = true;
  engine.addSample(msg);
  recentForClients.push({ t: msg.t, rssi: msg.rssi, noise: msg.noise });
  if (recentForClients.length > 80) recentForClients.shift();
}

// ---------- Swift sampler ----------
function startSampler() {
  const bin = path.join(ROOT, 'sampler', 'wifisampler');
  if (!existsSync(bin)) {
    console.error('sampler binary missing: run  swiftc -O sampler/wifisampler.swift -o sampler/wifisampler');
    return;
  }
  const proc = spawn(bin, ['40']); // 40 ms -> ~20 Hz effective
  let buf = '';
  proc.stdout.on('data', (d) => {
    buf += d.toString();
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.type === 'meta') meta = msg;
        else if (msg.type === 'sample') onSample(msg);
      } catch { /* partial line */ }
    }
  });
  proc.stderr.on('data', (d) => console.error('[sampler]', d.toString().trim()));
  proc.on('exit', (code) => {
    samplerAlive = false;
    console.error(`sampler exited (${code}), restarting in 2s`);
    setTimeout(startSampler, 2000);
  });
}

// ---------- Gateway RTT jitter ----------
function gatewayIp() {
  try {
    const out = execSync('route -n get default 2>/dev/null', { encoding: 'utf8' });
    const m = out.match(/gateway:\s+([0-9.]+)/);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

function startPing() {
  const gw = gatewayIp();
  if (!gw) { console.error('no default gateway found; RTT channel disabled'); return; }
  console.log(`RTT channel: pinging gateway ${gw} at 5 Hz`);
  const proc = spawn('ping', ['-i', '0.2', gw]);
  proc.stdout.on('data', (d) => {
    for (const line of d.toString().split('\n')) {
      const m = line.match(/time=([\d.]+) ms/);
      if (m) engine.addRtt(Date.now() / 1000, parseFloat(m[1]));
    }
  });
  proc.on('exit', () => setTimeout(startPing, 3000));
}

// ---------- ESP32 CSI ingestion (UDP JSON: {"csi":[amp,...], "node"?, "t"?}) ----------
function startCsiListener() {
  const sock = dgram.createSocket('udp4');
  let rejected = 0;
  sock.on('message', (msg) => {
    const frame = parseCsiFrame(msg);
    if (frame) engine.addCsi(frame.t, frame.csi, frame.node);
    else if (++rejected % 100 === 1) console.error(`CSI: rejected malformed frame (${rejected} so far)`);
  });
  sock.on('error', (e) => console.error('CSI socket error:', e.message));
  sock.bind(CSI_PORT, () => console.log(`CSI ingestion: UDP :${CSI_PORT} (ESP32 csi-tool JSON frames)`));
}

// ---------- HTTP + WS ----------
const app = express();
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});
app.use(express.static(path.join(ROOT, 'web')));
app.use('/vendor/three', express.static(path.join(ROOT, 'node_modules', 'three'), { maxAge: '7d' }));
app.use('/vendor/mediapipe', express.static(path.join(ROOT, 'node_modules', '@mediapipe', 'tasks-vision'), { maxAge: '7d' }));
app.get('/api/house', (_req, res) => {
  res.json(JSON.parse(readFileSync(path.join(ROOT, 'web', 'house.json'), 'utf8')));
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

setInterval(() => {
  if (!wss.clients.size) return;
  const features = engine.tick();
  const frame = JSON.stringify({
    type: 'frame',
    meta,
    samplerAlive,
    simulated: SIMULATE,
    samples: recentForClients.splice(0, recentForClients.length),
    features,
  });
  for (const ws of wss.clients) if (ws.readyState === 1) ws.send(frame);
}, 125); // 8 Hz

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'hello', meta, csiPort: CSI_PORT, simulated: SIMULATE }));
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error(`port ${PORT} is in use; set PORT=... to pick another`);
  else console.error('server error:', e.message);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`WiFi-Sense running: http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}${SIMULATE ? '  (SIMULATED WiFi channel)' : ''}`);
});

if (SIMULATE) {
  meta = SIM_META;
  startSimulator({ onSample, onRtt: (t, ms) => engine.addRtt(t, ms) });
} else if (IS_MAC) {
  startSampler();
  startPing();
} else {
  console.error('WiFi sampling needs macOS (CoreWLAN). Use  npm run simulate  to try the app here;');
  console.error('ESP32 CSI frames on UDP and the camera body tracking work on any platform.');
}
startCsiListener();
