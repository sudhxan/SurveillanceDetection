// rf-hud.js: RF presence panel, the top-bar room state and source chips.

import { $ } from './dom.js';

const STATE_LABEL = { calibrating: 'Calibrating', idle: 'Idle', motion: 'Motion', walking: 'Walking' };

export class RfHud {
  constructor() {
    this.lastState = '';
    this.lastSample = { rssi: NaN, noise: NaN };
  }

  /** @returns {string|null} the new state when it changed, else null */
  update(msg) {
    const f = msg.features;
    if (msg.samples?.length) this.lastSample = msg.samples.at(-1);
    let changed = null;
    if (f.state !== this.lastState) {
      changed = f.state;
      this.lastState = f.state;
      const pill = $('state-pill');
      pill.textContent = STATE_LABEL[f.state] ?? f.state;
      pill.className = `pill st-${f.state}`;
      void pill.offsetWidth; // restart the pop animation
      pill.classList.add('pop');
    }
    const conf = Math.round(f.confidence * 100);
    $('v-conf').textContent = `${conf}%`;
    $('conf-fill').style.width = `${conf}%`;
    $('v-motion').textContent = `${f.motionScore.toFixed(2)}×`;
    $('v-cadence').textContent = f.cadenceHz ? `${f.cadenceHz.toFixed(2)} steps/s` : '-';
    $('v-prom').textContent = f.gaitProminence.toFixed(1);
    const { rssi, noise } = this.lastSample;
    $('v-rssi').textContent = Number.isFinite(rssi) ? `${rssi} / ${noise} dBm` : '-';
    $('v-rtt').textContent = f.rttJitter ? `${f.rttJitter.toFixed(1)} ms σ` : '-';
    $('v-mode').textContent = msg.simulated ? 'Simulated' : f.csiActive ? 'CSI (ESP32)' : 'RSSI + RTT';
    $('v-nodes').textContent = f.csiNodes?.length
      ? f.csiNodes.map((n) => `${n.id}${n.live ? ' ●' : ' ○'}`).join('  ')
      : 'none';

    for (const id of ['rf-tag', 'sig-tag']) {
      const tag = $(id);
      tag.className = `tag ${msg.simulated ? 'simulated' : id === 'rf-tag' ? 'derived' : 'measured'}`;
      tag.textContent = msg.simulated ? 'Simulated' : id === 'rf-tag' ? 'Derived' : 'Measured';
    }

    const chip = $('chip-wifi');
    const live = msg.samplerAlive || f.csiActive;
    chip.className = `chip ${msg.simulated ? 'sim' : live ? 'ok' : 'bad'}`;
    const link = msg.meta ? `${msg.meta.band} ch${msg.meta.channel}` : '';
    chip.querySelector('span').textContent = msg.simulated
      ? 'WiFi: simulated'
      : live ? `WiFi: live ${link}` : 'WiFi: no sampler';
    return changed;
  }

  setConnected(ok) {
    if (ok) return;
    const chip = $('chip-wifi');
    chip.className = 'chip bad';
    chip.querySelector('span').textContent = 'WiFi: reconnecting…';
  }

  setBodySource(kind) {
    const chip = $('chip-body');
    chip.className = `chip ${kind === 'camera' ? 'ok' : kind === 'demo' ? 'sim' : ''}`;
    chip.querySelector('span').textContent = kind === 'camera' ? 'Body: camera' : kind === 'demo' ? 'Body: simulated' : 'Body: off';
  }
}
