// body-panel.js: the "Body motion" panel: what is moving right now, a body
// map that lights up per part, the joint angle/speed table, active gestures
// and finger articulation.

import { $, el, svg } from './dom.js';
import { FINGERS } from '../motion/landmarks.js';
import { heatRGB, cssRGB, hexCss } from '../core/palette.js';

// Front view of the subject: their right side is on the viewer's left.
const MAP_PARTS = [
  ['head', 'ellipse', { cx: 60, cy: 18, rx: 12, ry: 14 }],
  [null, 'rect', { x: 55, y: 31, width: 10, height: 9, rx: 3 }],
  ['chest', 'rect', { x: 40, y: 40, width: 40, height: 62, rx: 13 }],
  [null, 'rect', { x: 42, y: 99, width: 36, height: 21, rx: 8 }],
  ['upperArmR', 'rect', { x: 25, y: 43, width: 12, height: 42, rx: 6, transform: 'rotate(8 31 43)' }],
  ['forearmR', 'rect', { x: 20, y: 87, width: 11, height: 38, rx: 5.5, transform: 'rotate(5 25 87)' }],
  ['handR', 'rect', { x: 15, y: 126, width: 12, height: 17, rx: 5 }],
  ['upperArmL', 'rect', { x: 83, y: 43, width: 12, height: 42, rx: 6, transform: 'rotate(-8 89 43)' }],
  ['forearmL', 'rect', { x: 89, y: 87, width: 11, height: 38, rx: 5.5, transform: 'rotate(-5 95 87)' }],
  ['handL', 'rect', { x: 93, y: 126, width: 12, height: 17, rx: 5 }],
  ['thighR', 'rect', { x: 44, y: 118, width: 15, height: 51, rx: 7 }],
  ['thighL', 'rect', { x: 61, y: 118, width: 15, height: 51, rx: 7 }],
  ['shinR', 'rect', { x: 45, y: 170, width: 13, height: 44, rx: 6 }],
  ['shinL', 'rect', { x: 62, y: 170, width: 13, height: 44, rx: 6 }],
  ['footR', 'rect', { x: 39, y: 214, width: 19, height: 9, rx: 3.5 }],
  ['footL', 'rect', { x: 62, y: 214, width: 19, height: 9, rx: 3.5 }],
];
const MAP_JOINTS = {
  neck: [60, 37], shoulderR: [31, 45], shoulderL: [89, 45], elbowR: [26, 87], elbowL: [94, 87],
  wristR: [21, 125], wristL: [99, 125], hipR: [52, 119], hipL: [68, 119], kneeR: [51, 169], kneeL: [69, 169],
  ankleR: [51, 213], ankleL: [69, 213],
};
const TABLE = [
  ['Head', 'neck'], ['Torso', 'trunk'], ['Shoulder', 'shoulder'], ['Elbow', 'elbow'], ['Wrist', 'wrist'],
  ['Hip', 'hip'], ['Knee', 'knee'], ['Ankle', 'ankle'],
];
const REST_FILL = '#1a2a3a';

export class BodyPanel {
  /**
   * @param {{ onSelectPerson: (id:number) => void }} o
   */
  constructor({ onSelectPerson }) {
    this.onSelectPerson = onSelectPerson;
    this.parts = {};
    this.dots = {};
    this.cells = {};
    this.fingerBars = {};
    this.tabsKey = '';
    this.buildMap();
    this.buildTable();
    this.buildHands();
  }

  buildMap() {
    const map = $('bodymap');
    for (const [seg, tag, attrs] of MAP_PARTS) {
      const node = svg(tag, { ...attrs, class: 'part' });
      if (seg) this.parts[seg] = node;
      map.append(node);
    }
    for (const [id, [cx, cy]] of Object.entries(MAP_JOINTS)) {
      this.dots[id] = svg('circle', { cx, cy, r: 2.6, class: 'jdot' });
      map.append(this.dots[id]);
    }
    map.append(svg('text', { x: 3, y: 30, class: 'side', text: 'R' }), svg('text', { x: 111, y: 30, class: 'side', text: 'L' }));
  }

  buildTable() {
    const t = $('joint-table');
    t.append(el('div', { class: 'jt-head' }), el('div', { class: 'jt-head', text: 'Left' }), el('div', { class: 'jt-head', text: 'Right' }));
    for (const [name, type] of TABLE) {
      t.append(el('div', { class: 'jt-name', text: name }));
      const ids = type === 'neck' || type === 'trunk' ? [type] : [`${type}L`, `${type}R`];
      for (const id of ids) {
        const val = el('span', { class: 'jt-val', text: '-' });
        const rate = el('span', { class: 'jt-rate' });
        const bar = el('i');
        const cell = el('div', { class: `jt-cell${ids.length === 1 ? ' span' : ''}`, role: 'cell' },
          [val, rate, el('div', { class: 'jt-bar' }, [bar])]);
        t.append(cell);
        this.cells[id] = { cell, val, rate, bar, last: '' };
      }
    }
  }

  buildHands() {
    const wrap = $('hands');
    for (const [side, name] of [['L', 'Left hand'], ['R', 'Right hand']]) {
      const shape = el('span');
      const card = el('div', { class: 'hand-card off' }, [el('h3', {}, [name, shape])]);
      const bars = {};
      for (const f of FINGERS) {
        const i = el('i');
        card.append(el('div', { class: 'finger' }, [f.label, el('div', { class: 'bar' }, [i])]));
        bars[f.id] = i;
      }
      wrap.append(card);
      this.fingerBars[side] = { card, shape, bars };
    }
  }

  /** Show either the empty state or the live readout. */
  setSource(kind, label) {
    $('body-empty').hidden = !!kind;
    $('body-live').hidden = !kind;
    const tag = $('body-tag');
    tag.className = `tag ${kind === 'camera' ? 'measured' : kind === 'demo' ? 'simulated' : ''}`;
    tag.textContent = kind === 'camera' ? 'Measured' : kind === 'demo' ? 'Simulated' : 'No source';
    tag.title = label ?? '';
  }

  /**
   * @param {object[]} tracks  engine states, one per person
   * @param {number|null} selectedId
   * @param {number[]} colors  hex color per track id
   */
  update(tracks, selectedId, colors) {
    this.updateTabs(tracks, selectedId, colors);
    const s = tracks.find((t) => t.id === selectedId) ?? tracks[0];
    if (!s) {
      this.showNobody();
      return;
    }
    const color = colors[s.id] ?? 0x46d8ff;
    this.updateHeadline(s);
    this.updateMap(s, color);
    this.updateTable(s);
    this.updateGestures(s);
    this.updateHands(s);
  }

  showNobody() {
    $('hl-part').textContent = 'Nobody in view';
    $('hl-verb').textContent = 'Step into the camera view';
    $('hl-stats').textContent = '';
    $('gesture-chips').replaceChildren();
    for (const p of Object.values(this.parts)) p.style.fill = REST_FILL;
  }

  updateTabs(tracks, selectedId, colors) {
    const key = tracks.map((t) => t.id).join(',') + `|${selectedId}`;
    if (key === this.tabsKey) return;
    this.tabsKey = key;
    const tabs = $('person-tabs');
    tabs.replaceChildren();
    if (tracks.length < 2) return;
    for (const t of tracks) {
      const b = el('button', { role: 'tab', 'aria-selected': String(t.id === selectedId), text: `P${t.id}` });
      b.style.setProperty('--tab-color', hexCss(colors[t.id] ?? 0x46d8ff));
      b.onclick = () => this.onSelectPerson(t.id);
      tabs.append(b);
    }
  }

  updateHeadline(s) {
    const head = $('hl-part').parentElement;
    const j = s.dominant ? s.joints[s.dominant] : null;
    head.classList.toggle('still', !j);
    if (j) {
      $('hl-part').textContent = j.label;
      $('hl-verb').textContent = j.verb ?? 'moving';
      $('hl-stats').textContent = `${j.rate}°/s · ${Math.round(j.value)}°`;
    } else {
      $('hl-part').textContent = 'Holding still';
      $('hl-verb').textContent = s.gestures?.[0]?.label ?? '';
      $('hl-stats').textContent = '';
    }
  }

  updateMap(s, color) {
    for (const [seg, node] of Object.entries(this.parts)) {
      const a = s.segmentActivity[seg] ?? 0;
      node.style.fill = a > 0.02 ? cssRGB(heatRGB(a, color), 0.35 + a * 0.6) : REST_FILL;
    }
    for (const [id, dot] of Object.entries(this.dots)) {
      const j = s.joints[id];
      dot.classList.toggle('occluded', !j?.visible);
      dot.style.fill = j?.moving ? cssRGB(heatRGB(0.5 + j.activity / 2, color)) : '';
    }
  }

  updateTable(s) {
    for (const [id, c] of Object.entries(this.cells)) {
      const j = s.joints[id];
      if (!j) continue;
      let text;
      if (!j.visible) text = 'hidden';
      else if (id === 'neck') text = `${fmt(j.angles.yaw)} turn · ${fmt(j.angles.pitch)} tilt`;
      else if (id === 'trunk') text = `${fmt(j.angles.lean)} lean · ${fmt(j.angles.twist)} twist`;
      else text = fmt(j.value);
      if (text !== c.last) { c.val.textContent = text; c.last = text; }
      c.rate.textContent = j.moving ? `${j.rate}°/s` : '';
      c.bar.style.width = `${Math.round(j.activity * 100)}%`;
      c.cell.classList.toggle('moving', j.moving);
      c.cell.classList.toggle('occluded', !j.visible);
    }
  }

  updateGestures(s) {
    const box = $('gesture-chips');
    const labels = (s.gestures ?? []).map((g) => g.label);
    for (const side of ['L', 'R']) {
      const h = s.hands?.[side];
      if (h?.shapeLabel) labels.push(`${side === 'L' ? 'Left' : 'Right'}: ${h.shapeLabel}`);
    }
    const key = labels.join('|');
    if (key === box.dataset.key) return;
    box.dataset.key = key;
    box.replaceChildren(...labels.map((l) => el('span', { class: 'g', text: l })));
  }

  updateHands(s) {
    const any = s.hands?.L || s.hands?.R;
    $('hands').hidden = !any;
    if (!any) return;
    for (const side of ['L', 'R']) {
      const h = s.hands[side];
      const ui = this.fingerBars[side];
      ui.card.classList.toggle('off', !h);
      ui.shape.textContent = h?.shapeLabel ?? '';
      for (const f of FINGERS) ui.bars[f.id].style.width = h ? `${Math.round(h.fingers[f.id].curl * 100)}%` : '0%';
    }
  }
}

const fmt = (v) => `${Math.round(v)}°`;
