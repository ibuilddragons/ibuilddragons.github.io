// Connection from a player or display to the host, with automatic reconnects.
import { openPeer, keepPeerAlive, peerIdFor, normCode } from './common.js';

export class GameClient {
  /**
   * @param {object} o
   * @param {'player'|'display'} o.role
   * @param {string} o.code room code
   * @param {string} [o.name] player name
   * @param {string} [o.clientId] stable id for this player
   * @param {(msg:object)=>void} o.onMessage
   * @param {(status:string, detail?:string)=>void} o.onStatus  'connecting'|'connected'|'reconnecting'|'not-found'|'error'|'kicked'
   */
  constructor(o) {
    Object.assign(this, o);
    this.code = normCode(o.code);
    this.conn = null;
    this.everConnected = false;
    this.stopped = false;
    this.retryTimer = null;
  }

  async start() {
    if (this.stopped) return;
    this.onStatus('connecting');
    let peer;
    try {
      peer = await openPeer(undefined, 10000);
    } catch (e) {
      if (this.stopped) return;
      this.onStatus('error', 'Could not reach the connection server: ' + (e.message || e.type));
      this.retryTimer = setTimeout(() => this.start(), 4000);
      return;
    }
    if (this.stopped) { peer.destroy(); return; }
    this.peer = peer;
    keepPeerAlive(peer);
    peer.on('error', (e) => {
      // The game link doesn't go through the connection server, so while it's open these
      // errors don't affect it. keepPeerAlive re-registers with the server on its own.
      if (this.peer !== peer || this.conn?.open) return;
      if (e.type === 'peer-unavailable') {
        if (!this.everConnected) { this.onStatus('not-found'); this.stop(); }
        else this.scheduleReconnect(3000);
      } else if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(e.type)) {
        this.scheduleReconnect(3000);
      }
    });
    this.connect();
  }

  connect() {
    if (this.stopped) return;
    clearTimeout(this.retryTimer);
    // Forget the old connection before closing it, so its 'close' event isn't taken for a new drop.
    const old = this.conn;
    this.conn = null;
    try { old?.close(); } catch {}
    const conn = this.peer.connect(peerIdFor(this.code), { reliable: true });
    if (!conn) { this.scheduleReconnect(1500); return; }
    this.conn = conn;
    const openTimeout = setTimeout(() => {
      if (conn.open || this.conn !== conn) return;
      // The link to the connection server may be dead without the browser noticing: start afresh.
      this.conn = null;
      this.peer.destroy();
      this.scheduleReconnect(500);
    }, 10000);
    conn.on('open', () => {
      clearTimeout(openTimeout);
      if (this.conn !== conn) { conn.close(); return; }
      clearTimeout(this.retryTimer);
      this.everConnected = true;
      this.onStatus('connected');
      this.send({ t: 'hello', role: this.role, clientId: this.clientId, name: this.name });
    });
    conn.on('data', (msg) => {
      if (this.conn !== conn) return;
      if (msg?.t === 'kicked') { this.stop(); this.onStatus('kicked'); return; }
      try { this.onMessage(msg); } catch (e) { console.error(e); }
    });
    const lost = () => { clearTimeout(openTimeout); if (this.conn === conn && !this.stopped) this.scheduleReconnect(1500); };
    conn.on('close', lost);
    conn.on('error', lost);
  }

  scheduleReconnect(ms) {
    if (this.stopped) return;
    this.onStatus('reconnecting');
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      if (this.peer.destroyed) { this.start(); return; }
      if (this.peer.disconnected) { try { this.peer.reconnect(); } catch {} }
      this.connect();
    }, ms);
  }

  send(msg) {
    if (this.conn?.open) { try { this.conn.send(msg); return true; } catch {} }
    return false;
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    try { this.conn?.close(); } catch {}
    try { this.peer?.destroy(); } catch {}
  }
}
