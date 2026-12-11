// timeline.js: the activity log (body movements, gestures, RF state changes).

import { $, el } from './dom.js';

const MAX_ITEMS = 80;

export class Timeline {
  constructor() {
    this.list = $('log');
    this.recent = new Map(); // text -> ms, to drop repeats
    $('btn-clear-log').onclick = () => this.clear();
    this.clear();
  }

  clear() {
    this.list.replaceChildren(el('li', { class: 'empty-log', text: 'Movements, gestures and room changes appear here.' }));
    this.recent.clear();
  }

  /**
   * @param {{ type: 'movement'|'gesture'|'rf'|'system', text: string, detail?: string, who?: string }} e
   */
  add(e) {
    const now = Date.now();
    const key = `${e.who ?? ''}${e.text}`;
    if (now - (this.recent.get(key) ?? 0) < 1200) return;
    this.recent.set(key, now);
    this.list.querySelector('.empty-log')?.remove();
    const time = new Date(now).toLocaleTimeString([], { hour12: false });
    const text = el('span', { class: 'ltext', text: e.who ? `${e.who} · ${e.text}` : e.text });
    if (e.detail) text.append(el('span', { class: 'ldetail', text: e.detail }));
    this.list.prepend(el('li', { class: e.type }, [el('time', { text: time }), el('i', { class: 'ldot' }), text]));
    while (this.list.children.length > MAX_ITEMS) this.list.lastElementChild.remove();
    if (this.recent.size > 200) this.recent.clear();
  }
}
