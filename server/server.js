// server.js — WiFi sensing backend.
// Pipelines: Swift CoreWLAN sampler (RSSI/noise/rate @ ~20Hz)
//          + gateway ping (RTT jitter @ 5Hz)
//          + optional ESP32 CSI frames on UDP :5566
// -> SensingEngine -> WebSocket broadcast to the 3D frontend.

import express from 'express';
import { WebSocketServer } from 'ws';
import { spawn, execSync } from 'child_process';
import dgram from 'dgram';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { readFileSync, existsSync } from 'fs';
import { SensingEngine } from './dsp.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = process.env.PORT || 8777;
const CSI_PORT = 5566;

const engine = new SensingEngine();
let meta = null;
let samplerAlive = false;
const recentForClients = []; // small rolling buffer pushed with each WS frame

// ---------- Swift sampler ----------
function startSampler() {
  const bin = path.join(ROOT, 'sampler', 'wifisampler');
  if (!existsSync(bin)) {
    console.error('sampler binary missing — run: swiftc -O sampler/wifisampler.swift -o sampler/wifisampler');
    return;
  }
  const proc = spawn(bin, ['40']); // 40ms -> ~20Hz effective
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
        else if (msg.type === 'sample') {
          samplerAlive = true;
          engine.addSample(msg);
          recentForClients.push({ t: msg.t, rssi: msg.rssi, noise: msg.noise });
          if (recentForClients.length > 80) recentForClients.shift();
        }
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
  } catch { return null; }
}

function startPing() {
  const gw = gatewayIp();
  if (!gw) { console.error('no default gateway found; RTT channel disabled'); return; }
  console.log(`RTT channel: pinging gateway ${gw} at 5Hz`);
  const proc = spawn('ping', ['-i', '0.2', gw]);
  proc.stdout.on('data', (d) => {
    for (const line of d.toString().split('\n')) {
      const m = line.match(/time=([\d.]+) ms/);
      if (m) engine.addRtt(Date.now() / 1000, parseFloat(m[1]));
    }
  });
  proc.on('exit', () => setTimeout(startPing, 3000));
}

// ---------- ESP32 CSI ingestion (UDP NDJSON: {"csi":[amp,...]} ) ----------
function startCsiListener() {
  const sock = dgram.createSocket('udp4');
  sock.on('message', (msg) => {
    try {
      const frame = JSON.parse(msg.toString());
      if (Array.isArray(frame.csi)) {
        engine.addCsi(frame.t || Date.now() / 1000, frame.csi, frame.node || 'node-1');
      }
    } catch { /* ignore malformed */ }
  });
  sock.on('error', (e) => console.error('CSI socket error:', e.message));
  sock.bind(CSI_PORT, () => console.log(`CSI ingestion: UDP :${CSI_PORT} (ESP32 csi-tool JSON frames)`));
}

// ---------- HTTP + WS ----------
const app = express();
app.use(express.static(path.join(ROOT, 'web')));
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
    samples: recentForClients.splice(0, recentForClients.length),
    features,
  });
  for (const ws of wss.clients) if (ws.readyState === 1) ws.send(frame);
}, 125); // 8Hz

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'hello', meta, csiPort: CSI_PORT }));
});

server.listen(PORT, () => {
  console.log(`WiFi-Sense running: http://localhost:${PORT}`);
});

startSampler();
startPing();
startCsiListener();
