// Peer-to-peer networking over WebRTC data channels (PeerJS).
//
// The host registers the peer id `ckrs-<CODE>` on the public PeerJS broker and
// is authoritative for the game. The guest connects to that id, says hello with
// a client id (so a reconnecting guest is recognised), then exchanges JSON
// messages. Both sides ping each other so dead connections are noticed quickly.
//
// Status callbacks: 'opening' | 'waiting' | 'connecting' | 'connected' |
// 'reconnecting' | 'error' (info.code: 'taken' | 'not-found' | 'full' |
// 'version' | 'browser').

const PREFIX = 'ckrs-';
export const PROTOCOL = 1;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const PING_MS = 3000;
const TIMEOUT_MS = 12000;
const BROKER_ERRORS = ['network', 'server-error', 'socket-error', 'socket-closed', 'disconnected'];
const PEER_OPTIONS = { debug: 0 };

export const netAvailable = () => typeof window.Peer === 'function';

export function makeCode(length = 6) {
  const a = new Uint32Array(length);
  crypto.getRandomValues(a);
  return Array.from(a, (n) => CODE_ALPHABET[n % CODE_ALPHABET.length]).join('');
}

export function normalizeCode(input) {
  return String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
}

class Link {
  constructor({ onStatus, onMessage }) {
    this.onStatus = onStatus;
    this.onMessage = onMessage;
    this.peer = null;
    this.conn = null;
    this.destroyed = false;
    this.timers = new Set();
    this.brokerTimer = null;
    this.pingTimer = null;
    this.lastSeen = 0;
  }

  later(fn, ms) {
    const t = setTimeout(() => {
      this.timers.delete(t);
      if (!this.destroyed) fn();
    }, ms);
    this.timers.add(t);
    return t;
  }

  status(status, info = {}) {
    if (!this.destroyed) this.onStatus(status, info);
  }

  get connected() {
    return !!this.conn?.open;
  }

  send(msg) {
    if (!this.conn?.open) return false;
    try {
      this.conn.send(msg);
      return true;
    } catch (e) {
      console.warn('send failed', e);
      return false;
    }
  }

  startHeartbeat() {
    this.stopHeartbeat();
    this.lastSeen = Date.now();
    this.pingTimer = setInterval(() => {
      if (!this.conn) return;
      if (Date.now() - this.lastSeen > TIMEOUT_MS) this.dropConn(this.conn);
      else this.send({ type: 'ping' });
    }, PING_MS);
  }

  stopHeartbeat() {
    clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  // Lost the broker (not necessarily the friend): reconnect or rebuild the peer.
  handleBrokerTrouble() {
    if (this.destroyed || this.brokerTimer) return;
    this.brokerTimer = this.later(() => {
      this.brokerTimer = null;
      const p = this.peer;
      if (!p || p.destroyed) this.createPeer();
      else if (p.disconnected) {
        try { p.reconnect(); } catch { this.createPeer(); }
      }
    }, 1500);
  }

  destroy() {
    this.destroyed = true;
    this.stopHeartbeat();
    this.timers.forEach(clearTimeout);
    this.timers.clear();
    try { this.conn?.close(); } catch { /* already closed */ }
    try { this.peer?.destroy(); } catch { /* already destroyed */ }
  }
}

export class HostNet extends Link {
  constructor({ code, guestId = null, resume = false, ...callbacks }) {
    super(callbacks);
    this.code = code;
    this.guestId = guestId;
    this.resume = resume;
    this.claimTries = 0;
    this.createPeer();
  }

  createPeer() {
    if (this.destroyed) return;
    this.status('opening');
    const peer = new window.Peer(PREFIX + this.code, PEER_OPTIONS);
    this.peer = peer;
    peer.on('open', () => {
      if (peer !== this.peer) return;
      this.claimTries = 0;
      this.status(this.connected ? 'connected' : 'waiting', { guestId: this.guestId });
    });
    peer.on('connection', (conn) => {
      if (peer === this.peer && !this.destroyed) this.accept(conn);
    });
    peer.on('disconnected', () => {
      if (peer === this.peer) this.handleBrokerTrouble();
    });
    peer.on('error', (err) => {
      if (peer !== this.peer || this.destroyed) return;
      if (err.type === 'unavailable-id') {
        peer.destroy();
        // After a page refresh the broker may still hold our old id for a moment.
        if (this.resume && ++this.claimTries < 20) this.later(() => this.createPeer(), 1500);
        else this.status('error', { code: 'taken' });
      } else if (err.type === 'browser-incompatible') {
        this.status('error', { code: 'browser' });
      } else if (BROKER_ERRORS.includes(err.type)) {
        if (!this.connected) this.status('reconnecting');
        this.handleBrokerTrouble();
      } else {
        console.warn('peer error', err.type, err);
      }
    });
  }

  accept(conn) {
    let accepted = false;
    conn.on('data', (msg) => {
      if (this.destroyed || !msg || typeof msg !== 'object') return;
      if (!accepted) {
        if (msg.type !== 'hello') return;
        if (msg.v !== PROTOCOL) return this.reject(conn, 'version');
        const id = typeof msg.clientId === 'string' ? msg.clientId.slice(0, 64) : '';
        if (this.connected && this.conn !== conn && id !== this.guestId) return this.reject(conn, 'full');
        if (this.conn && this.conn !== conn) {
          const old = this.conn;
          this.conn = null;
          try { old.close(); } catch { /* already closed */ }
        }
        accepted = true;
        this.conn = conn;
        this.guestId = id;
        this.startHeartbeat();
        this.status('connected', { guestId: id });
        return;
      }
      if (conn !== this.conn) return;
      this.lastSeen = Date.now();
      if (msg.type !== 'ping') this.onMessage(msg);
    });
    conn.on('close', () => this.dropConn(conn));
    conn.on('error', () => this.dropConn(conn));
  }

  reject(conn, code) {
    try { conn.send({ type: 'error', code }); } catch { /* not open */ }
    setTimeout(() => { try { conn.close(); } catch { /* already closed */ } }, 500);
  }

  dropConn(conn) {
    if (conn !== this.conn) return;
    this.conn = null;
    this.stopHeartbeat();
    try { conn.close(); } catch { /* already closed */ }
    this.status('waiting', { guestId: this.guestId });
  }
}

export class GuestNet extends Link {
  constructor({ code, clientId, ...callbacks }) {
    super(callbacks);
    this.code = code;
    this.clientId = clientId;
    this.failures = 0;
    this.everConnected = false;
    this.retryTimer = null;
    this.createPeer();
  }

  createPeer() {
    if (this.destroyed) return;
    this.status(this.everConnected ? 'reconnecting' : 'connecting');
    const peer = new window.Peer(PEER_OPTIONS);
    this.peer = peer;
    peer.on('open', () => {
      if (peer === this.peer && !this.conn) this.connect();
    });
    peer.on('disconnected', () => {
      if (peer === this.peer) this.handleBrokerTrouble();
    });
    peer.on('error', (err) => {
      if (peer !== this.peer || this.destroyed) return;
      if (err.type === 'peer-unavailable') {
        // Host isn't online (yet/anymore).
        this.abandonConn();
        this.retry();
      } else if (err.type === 'browser-incompatible') {
        this.status('error', { code: 'browser' });
      } else if (BROKER_ERRORS.includes(err.type)) {
        this.handleBrokerTrouble();
      } else {
        console.warn('peer error', err.type, err);
      }
    });
  }

  connect() {
    const peer = this.peer;
    if (this.destroyed || !peer || !peer.open) return; // the peer's 'open' event will call us
    const conn = peer.connect(PREFIX + this.code, { reliable: true, serialization: 'json' });
    this.conn = conn;
    let opened = false;
    let gotData = false;
    const openTimer = setTimeout(() => {
      if (!opened && conn === this.conn && !this.destroyed) {
        this.abandonConn();
        this.retry();
      }
    }, 10000);

    conn.on('open', () => {
      opened = true;
      clearTimeout(openTimer);
      if (conn !== this.conn || this.destroyed) return;
      conn.send({ type: 'hello', v: PROTOCOL, clientId: this.clientId });
      this.startHeartbeat();
    });
    conn.on('data', (msg) => {
      if (conn !== this.conn || this.destroyed || !msg || typeof msg !== 'object') return;
      this.lastSeen = Date.now();
      if (msg.type === 'ping') return;
      if (msg.type === 'error') {
        this.status('error', { code: msg.code });
        this.destroy();
        return;
      }
      if (!gotData) {
        gotData = true;
        this.failures = 0;
        this.everConnected = true;
        this.status('connected');
      }
      this.onMessage(msg);
    });
    const lost = () => {
      clearTimeout(openTimer);
      this.dropConn(conn);
    };
    conn.on('close', lost);
    conn.on('error', lost);
  }

  abandonConn() {
    const c = this.conn;
    this.conn = null;
    this.stopHeartbeat();
    if (c) try { c.close(); } catch { /* already closed */ }
  }

  dropConn(conn) {
    if (conn !== this.conn) return;
    this.abandonConn();
    if (this.everConnected) this.status('reconnecting');
    this.retry();
  }

  retry() {
    if (this.destroyed || this.retryTimer) return;
    this.failures++;
    if (!this.everConnected && this.failures >= 4) {
      this.status('error', { code: 'not-found' });
      this.destroy();
      return;
    }
    const delay = Math.min(1000 * 2 ** (this.failures - 1), 5000);
    this.retryTimer = this.later(() => {
      this.retryTimer = null;
      if (!this.conn) this.connect();
    }, delay);
  }
}
