// feed.js: WebSocket connection to the sensing server, with backoff reconnect.

export class RfFeed {
  /**
   * @param {object} handlers
   * @param {(msg: object) => void} handlers.onFrame
   * @param {(connected: boolean) => void} handlers.onStatus
   */
  constructor({ onFrame, onStatus }) {
    this.onFrame = onFrame;
    this.onStatus = onStatus;
    this.delay = 1000;
    this.connect();
  }

  connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.onopen = () => {
      this.delay = 1000;
      this.onStatus(true);
    };
    ws.onmessage = (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.type === 'frame') this.onFrame(msg);
    };
    ws.onclose = () => {
      this.onStatus(false);
      setTimeout(() => this.connect(), this.delay);
      this.delay = Math.min(8000, this.delay * 1.6);
    };
  }
}
