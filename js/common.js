// Shared helpers for host, player, display and editor pages.

export const PEER_PREFIX = 'buzzboard-v1-';
export const MAX_TEAMS = 6;
export const TEAM_COLORS = ['#ef5350', '#42a5f5', '#66bb6a', '#ffa726', '#ab47bc', '#26c6da'];

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** Tiny DOM builder: h('div', {class:'x', onclick: fn}, 'text', childNode) */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') {
      for (const [sk, sv] of Object.entries(v)) {
        if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv;
      }
    }
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'value') el.value = v;
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function uid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export function makeRoomCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let s = '';
  const buf = crypto.getRandomValues(new Uint8Array(4));
  for (const b of buf) s += A[b % A.length];
  return s;
}

export const normCode = (c) => (c || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
export const peerIdFor = (code) => PEER_PREFIX + normCode(code);

export function siteBase() {
  // Directory URL of the current page (works on GitHub Pages sub-paths).
  return location.href.replace(/[?#].*$/, '').replace(/[^/]*$/, '');
}
export const joinUrl = (code) => `${siteBase()}index.html?room=${normCode(code)}`;

export function formatScore(n) {
  const v = Number(n) || 0;
  return (v < 0 ? '−$' : '$') + Math.abs(v).toLocaleString();
}

/** A gain or loss: "+$400" or "−$400". */
export const formatDelta = (n) => (Number(n) > 0 ? '+' : '') + formatScore(n);

/** Heading saying whose turn it is to pick: { text, team } from public state, or null when nobody is picking. */
export function turnInfo(s) {
  if (!s || !(s.phase === 'board' || (s.phase === 'clue' && s.clue?.stage === 'answer'))) return null;
  if (s.categories.every((c) => c.clues.every((q) => q.used))) return { text: 'ROUND COMPLETE', team: null };
  const team = s.teams.find((t) => t.id === s.control) || null;
  if (!team) return { text: 'HOST DECIDES WHO PICKS FIRST', team };
  const name = team.name.toUpperCase();
  return { text: `${name}${name.endsWith('S') ? '’' : '’S'} TURN TO PICK`, team };
}

export function toast(msg, ms = 2600) {
  let wrap = $('#toasts');
  if (!wrap) { wrap = h('div', { id: 'toasts' }); document.body.append(wrap); }
  const t = h('div', { class: 'toast' }, msg);
  wrap.append(t);
  setTimeout(() => t.classList.add('out'), ms);
  setTimeout(() => t.remove(), ms + 400);
}

export function copyText(text) {
  navigator.clipboard?.writeText(text).then(() => toast('Copied'), () => prompt('Copy this:', text));
}

/** Create a PeerJS peer and resolve once it is registered with the broker (or give up after `timeoutMs`, if set). */
export function openPeer(id, timeoutMs) {
  return new Promise((resolve, reject) => {
    if (typeof Peer === 'undefined') { reject(new Error('PeerJS failed to load (are you offline?)')); return; }
    const peer = id ? new Peer(id, { debug: 1 }) : new Peer({ debug: 1 });
    const onErr = (err) => { cleanup(); try { peer.destroy(); } catch {} reject(err); };
    const onOpen = () => { cleanup(); resolve(peer); };
    const timer = timeoutMs && setTimeout(() => onErr(new Error('timed out')), timeoutMs);
    const cleanup = () => { clearTimeout(timer); peer.off('open', onOpen); peer.off('error', onErr); };
    peer.on('open', onOpen);
    peer.on('error', onErr);
  });
}

/** Keep a peer registered with the signalling broker if it drops. */
export function keepPeerAlive(peer) {
  peer.on('disconnected', () => {
    setTimeout(() => { if (!peer.destroyed && peer.disconnected) try { peer.reconnect(); } catch {} }, 1500);
  });
}

// ---- Sound effects (synthesised, no files needed) ----
let actx;
function ctx() {
  actx = actx || new (window.AudioContext || window.webkitAudioContext)();
  if (actx.state === 'suspended') actx.resume();
  return actx;
}
export function unlockAudio() { try { ctx(); } catch {} }
export function sfx(kind) {
  try {
    const c = ctx();
    const now = c.currentTime;
    const tone = (freq, start, dur, type = 'square', vol = 0.08) => {
      const o = c.createOscillator(), g = c.createGain();
      o.type = type; o.frequency.value = freq;
      g.gain.setValueAtTime(vol, now + start);
      g.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
      o.connect(g).connect(c.destination);
      o.start(now + start); o.stop(now + start + dur + 0.02);
    };
    if (kind === 'buzz') { tone(880, 0, 0.12); tone(1320, 0.1, 0.18); }
    else if (kind === 'right') { tone(660, 0, 0.12, 'triangle', 0.15); tone(990, 0.12, 0.25, 'triangle', 0.15); }
    else if (kind === 'wrong') { tone(220, 0, 0.35, 'sawtooth', 0.07); }
    else if (kind === 'timeout') { tone(400, 0, 0.15, 'sine', 0.15); tone(300, 0.18, 0.3, 'sine', 0.15); }
    else if (kind === 'early') { tone(160, 0, 0.12, 'square', 0.05); }
    else if (kind === 'open') { tone(1200, 0, 0.06, 'sine', 0.06); }
  } catch {}
}

// ---- Media ----
export const isDataUrl = (s) => typeof s === 'string' && s.startsWith('data:');

export function guessKind(src, mime = '') {
  const s = (mime || src || '').toLowerCase();
  if (s.startsWith('data:image') || s.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg|avif|bmp)(\?|$)/.test(s)) return 'image';
  if (s.startsWith('data:audio') || s.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|aac|flac|opus)(\?|$)/.test(s)) return 'audio';
  if (s.startsWith('data:video') || s.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogv)(\?|$)/.test(s)) return 'video';
  return null;
}

/**
 * Media player bound to a container. Renders images/videos, plays audio through
 * a single reused <audio> element (so mobile autoplay unlocking sticks).
 */
export class MediaStage {
  constructor(container) {
    this.el = container;
    this.audio = new Audio();
    this.audio.preload = 'auto';
    this.muted = false;
    this.key = null;
    this.videos = [];
  }
  /** Call from a user gesture so later playback is allowed on phones. */
  unlock() {
    unlockAudio();
    const a = this.audio;
    a.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
    a.play().catch(() => {});
  }
  setMuted(m) {
    this.muted = m;
    this.audio.muted = m;
    this.videos.forEach((v) => (v.muted = m));
  }
  /** items: [{kind, src}] with src resolved (may be null while loading). */
  show(key, items, { autoplay = true, allowSound = true } = {}) {
    const sig = key + '|' + items.map((m) => m.kind + ':' + (m.src ? m.src.length + m.src.slice(-24) : 'x')).join(',');
    if (sig === this.sig) return;
    const sameClue = key === this.key;
    this.sig = sig;
    this.key = key;
    this.el.innerHTML = '';
    this.videos = [];
    const audioItem = items.find((m) => m.kind === 'audio');
    if (!sameClue || !audioItem) this.stop();
    for (const m of items) {
      if (!m.src) { this.el.append(h('div', { class: 'media-loading' }, 'Loading ' + m.kind + '…')); continue; }
      if (m.kind === 'image') this.el.append(h('img', { src: m.src, alt: '' }));
      else if (m.kind === 'video') {
        const v = h('video', { src: m.src, playsInline: true, controls: false, preload: 'auto' });
        v.muted = this.muted || !allowSound;
        this.videos.push(v);
        this.el.append(v);
        if (autoplay) v.play().catch(() => {});
      } else if (m.kind === 'audio') {
        this.el.append(h('div', { class: 'media-audio' }, '♪ Audio clue'));
        if (allowSound && (!sameClue || this.audio.dataset.src !== m.src)) {
          this.audio.dataset.src = m.src;
          this.audio.src = m.src;
          this.audio.muted = this.muted;
          if (autoplay) this.audio.play().catch(() => {});
        }
      }
    }
    this.el.hidden = items.length === 0;
  }
  play() {
    if (this.audio.src && this.audio.dataset.src) { this.audio.currentTime = 0; this.audio.play().catch(() => {}); }
    this.videos.forEach((v) => { v.currentTime = 0; v.play().catch(() => {}); });
  }
  /** Continue paused audio/video from where it stopped. */
  resume() {
    if (this.audio.src && this.audio.dataset.src) this.audio.play().catch(() => {});
    this.videos.forEach((v) => v.play().catch(() => {}));
  }
  stop() {
    try { this.audio.pause(); } catch {}
    this.videos.forEach((v) => v.pause());
  }
  clear() {
    this.stop();
    this.audio.removeAttribute('src');
    delete this.audio.dataset.src;
    this.el.innerHTML = '';
    this.el.hidden = true;
    this.sig = null;
    this.key = null;
    this.videos = [];
  }
}

/** Client-side cache of media sent by the host as data (key -> data URL). */
export class MediaCache {
  constructor() { this.map = new Map(); }
  put(ref, data) { this.map.set(ref, data); }
  resolve(items = []) {
    return items.map((m) => ({ kind: m.kind, src: m.src ? new URL(m.src, siteBase()).href : this.map.get(m.ref) || null }));
  }
}

/** Render a QR code for a URL if the qrcode library loaded. */
export function renderQR(el, text, size = 160) {
  el.innerHTML = '';
  if (typeof QRCode === 'undefined') return;
  try { new QRCode(el, { text, width: size, height: size, correctLevel: QRCode.CorrectLevel.M }); } catch {}
}

export function readFileAsDataURL(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(file);
  });
}

export function downloadJSON(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const a = h('a', { href: URL.createObjectURL(blob), download: filename });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

export const slug = (s) => (s || 'board').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'board';

/** Validate/normalise a board object loaded from JSON. */
export function normalizeBoard(b) {
  if (!b || !Array.isArray(b.rounds)) throw new Error('Not a board file (missing "rounds")');
  return {
    id: b.id || uid(),
    title: String(b.title || 'Untitled board'),
    updatedAt: b.updatedAt || Date.now(),
    rounds: b.rounds.map((r, ri) => ({
      name: String(r.name || `Round ${ri + 1}`),
      categories: (r.categories || []).map((c) => ({
        name: String(c.name || ''),
        clues: (c.clues || []).map((q) => ({
          value: Number(q.value) || 0,
          clue: String(q.clue || ''),
          answer: String(q.answer || ''),
          dd: !!q.dd,
          media: (q.media || []).filter((m) => m && m.src).map((m) => ({ kind: m.kind || guessKind(m.src) || 'image', src: String(m.src) })),
        })),
      })),
    })),
    ...(b.password ? { password: String(b.password) } : {}),
  };
}

// ---------- Board password lock ----------
// A light deterrent only: the password is stored in plain text in the board's JSON.
// Once a board is unlocked it stays unlocked for the rest of the browser tab's session.
const UNLOCK_KEY = 'buzzboard-unlocked';
function unlockedKeys() {
  try { return new Set(JSON.parse(sessionStorage.getItem(UNLOCK_KEY)) || []); } catch { return new Set(); }
}
export function markUnlocked(key) {
  const set = unlockedKeys();
  set.add(key);
  try { sessionStorage.setItem(UNLOCK_KEY, JSON.stringify([...set])); } catch {}
}
export const isLocked = (b) => !!(b && b.password);

/** Ask for the board's password if it has one. Resolves true when the board may be opened. */
export async function unlockBoard(board, key = board?.id) {
  if (!isLocked(board)) return true;
  if (key && unlockedKeys().has(key)) return true;
  const ok = await askPassword(board.title, board.password);
  if (ok && key) markUnlocked(key);
  return ok;
}

function askPassword(title, password) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'password', autocomplete: 'off', 'aria-label': 'Password' });
    const err = h('p', { class: 'small', style: { color: 'var(--bad)', margin: 0 }, hidden: true }, 'Wrong password.');
    let result = false;
    const dlg = h('dialog', { style: { width: 'min(420px, calc(100vw - 32px))' } },
      h('form', { method: 'dialog', class: 'stack', onsubmit: (e) => {
        if (input.value === password) { result = true; return; }
        e.preventDefault();
        err.hidden = false;
        input.select();
      } },
        h('h2', { style: { margin: 0 } }, '🔒 Locked board'),
        h('p', { style: { margin: 0 } }, `"${title}" is password protected.`),
        h('label', {}, 'Password', input),
        err,
        h('div', { class: 'row' }, h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancel'),
          h('button', { class: 'primary' }, 'Unlock')),
      ));
    dlg.addEventListener('close', () => { dlg.remove(); resolve(result); });
    document.body.append(dlg);
    dlg.showModal();
    input.focus();
  });
}

export function newBoard(title = 'New board') {
  return {
    id: uid(),
    title,
    updatedAt: Date.now(),
    rounds: [makeRound('Round 1', 6, 5, 200)],
  };
}
export function makeRound(name, cols, rows, base) {
  return {
    name,
    categories: Array.from({ length: cols }, (_, i) => ({
      name: `Category ${i + 1}`,
      clues: Array.from({ length: rows }, (_, r) => ({ value: base * (r + 1), clue: '', answer: '', dd: false, media: [] })),
    })),
  };
}

// ---------- Clue reading clock (shared by host, players and display) ----------
/**
 * Mirrors the host's reading clock from the public clue state: how much clue text is
 * on screen and how much time is left. Call set() whenever a new state arrives.
 */
export class ClueClock {
  constructor() { this.set(null); }
  set(clue) { this.c = clue || null; this.at = Date.now(); }
  elapsed() {
    const p = this.c?.progress;
    if (!p) return 0;
    return Math.min(p.limitMs, p.elapsedMs + (p.running ? Date.now() - this.at : 0));
  }
  /** Number of clue characters to show. */
  shown() {
    const c = this.c, p = c?.progress, len = (c?.text || '').length;
    if (!p) return 0;
    if (p.full) return len;
    return Math.min(len, Math.floor((this.elapsed() * p.cps) / 1000));
  }
  /** Timer bars to show: the clue's time limit (frozen while paused) and the answer timer. */
  timers() {
    const c = this.c, out = [];
    const p = c?.progress;
    if (p && !p.full && ['reading', 'buzzed', 'paused'].includes(c.stage)) {
      out.push({ kind: 'clue', left: Math.max(0, p.limitMs - this.elapsed()), totalMs: p.limitMs, paused: !p.running });
    }
    const a = c?.answerTimer;
    if (a) out.push({ kind: 'answer', left: Math.max(0, a.remainingMs - (Date.now() - this.at)), totalMs: a.totalMs });
    return out;
  }
}

/** Show the first n characters of text in el; with showRest, the rest is shown dimmed (host view). */
export function updateStream(el, text, n, showRest = false) {
  if (!el) return;
  const k = n + (showRest ? 'r' : '') + ':' + text.length;
  if (el.dataset.n === k) return;
  el.dataset.n = k;
  el.replaceChildren(text.slice(0, n), showRest && n < text.length ? h('span', { class: 'unread' }, text.slice(n)) : '');
}

// ---------- Timer bar (shrinks and goes from green to red) ----------
const TIMER_LABELS = { clue: 'Time left', answer: 'Time to answer' };

/** A timer bar element; update it with updateTimerBars(). */
export function timerBar(kind) {
  return h('div', { class: 'timer-bar', 'data-kind': kind }, h('div', { class: 'fill' }), h('span', { class: 'lbl' }, TIMER_LABELS[kind] || ''));
}

/** Update every .timer-bar on the page from a list of { kind, left, totalMs, paused }. */
export function updateTimerBars(timers) {
  for (const el of document.querySelectorAll('.timer-bar')) {
    const t = timers.find((x) => x.kind === el.dataset.kind);
    if (!t) continue;
    const f = t.totalMs > 0 ? Math.min(1, t.left / t.totalMs) : 0;
    el.firstChild.style.width = (f * 100).toFixed(1) + '%';
    el.firstChild.style.background = `hsl(${Math.round(120 * f)} 75% 45%)`;
    const secs = (t.left / 1000).toFixed(1) + 's';
    el.lastChild.textContent = t.left <= 0 ? "Time's up" : t.paused ? `Paused · ${secs} left` : `${TIMER_LABELS[t.kind]} · ${secs}`;
    el.classList.toggle('done', t.left <= 0);
    el.classList.toggle('paused', !!t.paused);
  }
}

/** "Category · B · $400" heading for a clue in public state (label/value may be hidden). */
export function clueHeading(c) {
  const amount = c.dd && c.wager != null ? formatScore(c.wager) : c.value != null ? formatScore(c.value) : null;
  return [c.category, c.label, amount].filter(Boolean).join(' · ');
}

/** Text for a board cell in public state: a letter when values are hidden, else the $ value. */
/** Text for a board cell: the revealed answer once the clue is used, otherwise its letter or $ value. */
export const cellText = (q) => (!q ? '' : q.used ? q.answer || '' : q.label || '$' + q.value);
