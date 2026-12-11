// demo-source.js: SIMULATED landmarks from a scripted choreography.
//
// Shapes its output exactly like the camera source (including a little
// landmark jitter) so the full pipeline runs without a camera. The UI labels
// everything from this source as SIMULATED.

import { Choreography } from '../motion/choreography.js';
import { synthesizePerson } from '../motion/synthetic-pose.js';

const gauss = () => (Math.random() + Math.random() + Math.random() + Math.random() - 2) * 0.87;

export class DemoSource {
  constructor({ noise = 0.003, fps = 30 } = {}) {
    this.kind = 'demo';
    this.noise = noise;
    this.interval = 1000 / fps;
    this.choreo = new Choreography();
    this.running = false;
    this.t0 = 0;
    this.lastMs = -Infinity;
    this.move = '';
  }

  get label() {
    return `Simulation · ${this.move}`;
  }

  async start() {
    this.running = true;
    this.t0 = performance.now();
    this.lastMs = -Infinity;
  }

  stop() {
    this.running = false;
  }

  poll(nowMs) {
    if (!this.running || nowMs - this.lastMs < this.interval) return null;
    this.lastMs = nowMs;
    const t = (nowMs - this.t0) / 1000;
    const { params, hands, label } = this.choreo.sample(t);
    this.move = label;
    const person = synthesizePerson(params, hands);
    const j = (p) => ({ ...p, x: p.x + gauss() * this.noise, y: p.y + gauss() * this.noise, z: p.z + gauss() * this.noise });
    person.world = person.world.map(j);
    return { t: nowMs / 1000, people: [person], source: 'demo' };
  }
}
