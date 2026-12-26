import { $, h, uid, normCode, formatScore, sfx, MediaStage, MediaCache, toast, timerBar, updateTimerBars, updateStream, ClueClock, clueHeading, cellText, formatDelta, turnInfo } from './common.js';
import { GameClient } from './client.js';

const params = new URLSearchParams(location.search);
const store = {
  get: (s, k) => { try { return s.getItem(k); } catch { return null; } },
  set: (s, k, v) => { try { s.setItem(k, v); } catch {} },
  del: (s, k) => { try { s.removeItem(k); } catch {} },
};

let client = null;
let state = null;
let results = [];           // judged buzzes of the whole game, newest first
let logTeam = null;         // team whose log is open, or null for everyone's
let wasFocused = false;     // whether the last render showed only the clue
let myId = null;
let myName = '';
let pendingBuzz = null;     // clue key we just buzzed on (waiting for the host's answer)
const clock = new ClueClock(); // how much clue text to show and how much time is left
let muted = store.get(localStorage, 'bb-muted') === '1';
const cache = new MediaCache();
const stage = new MediaStage(h('div', { class: 'media' }));

// ---------------- Join ----------------
const codeInput = $('#codeInput');
const nameInput = $('#nameInput');
codeInput.value = normCode(params.get('room') || '');
nameInput.value = store.get(localStorage, 'bb-name') || '';
codeInput.addEventListener('input', () => { codeInput.value = normCode(codeInput.value); updateDisplayLink(); });
function updateDisplayLink() { $('#displayLink').href = 'display.html' + (codeInput.value.length === 4 ? '?room=' + codeInput.value : ''); }
updateDisplayLink();
if (codeInput.value && !nameInput.value) nameInput.focus(); else if (!codeInput.value) codeInput.focus();

$('#joinForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = normCode(codeInput.value);
  const name = nameInput.value.trim();
  if (code.length !== 4) { $('#joinStatus').textContent = 'Room codes are 4 letters.'; return; }
  if (!name) return;
  stage.unlock(); // user gesture: allow audio later on phones
  join(code, name);
});

function join(code, name) {
  myName = name;
  store.set(localStorage, 'bb-name', name);
  let cid = store.get(sessionStorage, 'bb-client-' + code);
  if (!cid) { cid = uid(); store.set(sessionStorage, 'bb-client-' + code, cid); }
  myId = cid;
  $('#joinStatus').textContent = 'Connecting…';
  client = new GameClient({ role: 'player', code, name, clientId: cid, onMessage, onStatus });
  client.start();
  history.replaceState(null, '', '?room=' + code);
}

function onStatus(st, detail) {
  const banner = $('#connBanner');
  if (st === 'connected') {
    banner.hidden = true;
    store.set(sessionStorage, 'bb-joined', client.code);
  } else if (st === 'reconnecting') {
    banner.hidden = false; banner.textContent = 'Connection lost — reconnecting…';
  } else if (st === 'not-found') {
    store.del(sessionStorage, 'bb-joined');
    showJoin(`Room ${client.code} wasn't found. Check the code with your host.`);
  } else if (st === 'kicked') {
    store.del(sessionStorage, 'bb-joined');
    showJoin('The host removed you from the game.');
  } else if (st === 'error') {
    $('#joinStatus').textContent = detail || 'Connection error';
    banner.hidden = false; banner.textContent = detail || 'Connection error — retrying…';
  }
}

function showJoin(msg) {
  client?.stop();
  client = null; state = null; results = []; logTeam = null;
  stage.clear();
  $('#play').hidden = true;
  $('#join').hidden = false;
  $('#joinStatus').textContent = msg || '';
}

// ---------------- Messages ----------------
function onMessage(msg) {
  switch (msg.t) {
    case 'welcome':
      myId = msg.clientId; myName = msg.name;
      $('#join').hidden = true;
      $('#play').hidden = false;
      break;
    case 'state': {
      const prevKey = state?.clue?.key;
      state = msg.s;
      clock.set(state.clue);
      if (state.clue?.key !== prevKey || state.clue?.stage !== 'reading') pendingBuzz = null;
      if (state.clue?.winner?.clientId === myId && prevWinner !== myId && !muted) { sfx('buzz'); navigator.vibrate?.([60, 40, 60]); }
      prevWinner = state.clue?.winner?.clientId || null;
      render();
      break;
    }
    case 'results':
      results = msg.list;
      render();
      break;
    case 'media':
      cache.put(msg.ref, msg.data);
      render();
      break;
    case 'mediaCmd':
      if (msg.cmd === 'play') stage.play();
      else if (msg.cmd === 'resume') stage.resume();
      else stage.stop();
      break;
  }
}
let prevWinner = null;

// ---------------- Rendering ----------------
const myTeam = () => state?.teams.find((t) => t.members.some((m) => m.clientId === myId));
const teamById = (id) => state?.teams.find((t) => t.id === id);

/** While a clue is being played, only the clue, the scores and the buzzer are on screen. */
const clueFocus = () => state?.phase === 'clue' && !!state.clue && !['wager', 'answer'].includes(state.clue.stage);

function render() {
  if (!state) return;
  const t = myTeam();
  document.documentElement.style.setProperty('--team', t?.color || 'var(--line)');
  $('#pName').textContent = myName;
  $('#pTeam').textContent = t ? t.name : 'No team yet';
  $('#pScore').textContent = t ? formatScore(t.score) : '';
  renderTurn();
  $('#muteBtn').textContent = muted ? '🔇' : '🔊';
  stage.setMuted(muted || !state.settings.playerAudio);

  const main = $('#pmain');
  const parts = [];
  const choose = state.settings.assignMode === 'choose';

  if (state.phase === 'lobby' || !t) {
    parts.push(h('div', { class: 'card stack' },
      h('h2', { style: { margin: 0 } }, state.title),
      choose ? h('div', { class: 'muted' }, t ? 'You can switch teams until the game starts.' : 'Pick your team:') :
        h('div', { class: 'muted' }, t ? `You're on ${t.name}.` : 'The host will put you on a team.'),
      choose ? h('div', { class: 'team-pick' }, state.teams.map((tm) => h('button', {
        class: tm === t ? 'mine' : '', style: { '--team': tm.color },
        disabled: state.phase !== 'lobby' && !!t,
        onclick: () => client.send({ t: 'team', teamId: tm.id }),
      }, tm.name, h('span', { class: 'muted small' }, tm.members.map((m) => m.name).join(', ') || 'empty')))) : null,
      state.phase === 'lobby' ? h('div', { class: 'waiting', style: { padding: '.5rem 0' } }, 'Waiting for the host to start…') : null,
    ));
  }

  if (state.phase === 'over') {
    const top = topPlayers();
    parts.push(h('div', { class: 'card', style: { textAlign: 'center' } }, h('h2', { style: { margin: 0 } }, '🏆 Final scores'),
      top.length ? h('div', { class: 'muted', style: { marginTop: '.4rem' } }, `Top earner: ${top.map((m) => m.name).join(' and ')} with ${formatScore(top[0].total)}`) : null));
  } else if (state.phase === 'clue' && state.clue) {
    const c = state.clue;
    const card = h('div', { class: 'pclue' },
      h('div', { class: 'clue-meta' }, clueHeading(c)));
    if (c.stage === 'wager') {
      stage.clear();
      card.append(h('div', { class: 'dd-banner' }, 'DAILY DOUBLE'), h('div', {}, `${teamById(c.ddTeam)?.name || 'A team'} is making a wager…`));
    } else if (c.stage === 'ready') {
      stage.clear();
      card.append(h('div', { class: 'waiting', style: { padding: '1rem 0' } }, 'Get ready… the host is about to read the clue.'));
    } else {
      card.append(h('div', { class: 'clue-text', id: 'pClueText' }));
      card.append(stage.el);
      stage.show(c.key, cache.resolve(c.media), { allowSound: state.settings.playerAudio });
      if (['buzzed', 'paused'].includes(c.stage)) stage.stop();
      if (c.stage === 'paused') card.append(h('div', { class: 'muted small' }, 'Paused. The host will resume the clue.'));
      for (const tm of clock.timers()) card.append(timerBar(tm.kind));
      if (c.stage === 'answer') card.append(h('div', { class: 'answer-text' }, c.answer || ''));
      if (c.result && c.stage === 'answer') {
        const rt = teamById(c.result.teamId);
        card.append(h('div', { class: 'small' }, `${rt?.name} ${c.result.correct ? '✓' : '✗'} ${c.result.correct ? '+' : '−'}${formatScore(c.result.amount)}`));
      }
    }
    parts.push(card);
  } else if (state.phase === 'board') {
    stage.clear();
    parts.push(renderBoard());
  }
  if (state.phase !== 'clue') stage.clear();

  const focused = clueFocus();
  if (!focused) {
    // Between clues: everyone on each team, and the buzz log.
    const listed = state.phase === 'lobby' && choose; // the team buttons already list everyone
    const side = [listed ? null : renderTeamCards(), state.phase === 'lobby' ? null : renderResults()].filter(Boolean);
    const wide = !['lobby', 'over'].includes(state.phase) && parts.length;
    parts.splice(0, parts.length, h('div', { class: 'between' + (wide ? ' wide' : '') },
      h('div', { class: 'col' }, parts.slice()), side.length ? h('div', { class: 'col' }, side) : null));
  } else {
    parts.push(h('div', { class: 'mini-scores' }, state.teams.map((tm) => h('div', {
      class: 'score' + (tm.id === state.control ? ' control' : '') + (state.clue?.winner?.teamId === tm.id ? ' buzzed' : '') + (state.clue?.lockedTeams?.includes(tm.id) ? ' locked' : ''),
      style: { '--team': tm.color },
    }, h('div', { class: 'name' }, tm.name), h('div', { class: 'pts' + (tm.score < 0 ? ' neg' : '') }, formatScore(tm.score))))));
  }
  // Rebuilding the page must not lose the reader's place in the log or their keyboard focus.
  const logTop = $('#logList')?.scrollTop || 0;
  const focusKey = main.contains(document.activeElement) ? document.activeElement.dataset.fk : null;
  main.replaceChildren(...parts);
  if ($('#logList')) $('#logList').scrollTop = logTop;
  if (focusKey) [...main.querySelectorAll('[data-fk]')].find((el) => el.dataset.fk === focusKey)?.focus({ preventScroll: true });
  if (focused && !wasFocused) window.scrollTo(0, 0); // they may have been reading the log further down
  wasFocused = focused;
  $('#buzzWrap').hidden = !focused;
  tick();
  renderBuzzer();
}

function renderTurn() {
  const el = $('#turn');
  const info = turnInfo(state);
  el.hidden = !info;
  if (!info) return;
  const mine = !!info.team && info.team === myTeam();
  el.className = 'turn' + (mine ? ' mine' : '');
  el.style.setProperty('--turn', info.team?.color || 'var(--gold)');
  const sub = mine ? 'That’s your team! Tell the host which clue you want.' : '';
  if (el.textContent !== info.text + sub) el.replaceChildren(info.text, sub && h('span', { class: 'sub' }, sub)); // announced once by screen readers
}

/** Everyone who is on a team or earned money for it: { clientId, name, online, total, right, wrong }. */
function teamMembers(tm) {
  const map = new Map(tm.members.map((m) => [m.clientId, { ...m, total: 0, right: 0, wrong: 0 }]));
  for (const e of results) {
    if (e.teamId !== tm.id || !e.clientId) continue;
    if (!map.has(e.clientId)) map.set(e.clientId, { clientId: e.clientId, name: e.name, online: false, left: true, total: 0, right: 0, wrong: 0 });
    const m = map.get(e.clientId);
    m.total += e.amount;
    if (e.correct) m.right++; else if (e.correct === false) m.wrong++;
  }
  return [...map.values()];
}

/** The member(s) with the highest total, if anyone is above zero. */
function best(members) {
  const max = Math.max(0, ...members.map((m) => m.total));
  return max > 0 ? members.filter((m) => m.total === max) : [];
}
const topPlayers = () => best(state.teams.flatMap(teamMembers));

const money = (n, text = formatScore(n)) => h('span', { class: 'money' + (n > 0 ? ' up' : n < 0 ? ' down' : '') }, text);

function renderTeamCards() {
  const playing = state.phase !== 'lobby';
  const order = state.phase === 'over' ? state.final.map(teamById).filter(Boolean) : state.teams;
  return h('div', { class: 'team-cards' }, order.map((tm, i) => {
    const members = teamMembers(tm).filter((m) => !m.left);
    const top = best(teamMembers(tm));
    const name = (state.phase === 'over' ? `${i + 1}. ` : '') + tm.name;
    return h('div', { class: 'team-card' + (logTeam === tm.id ? ' open' : ''), style: { '--team': tm.color } },
      playing
        ? h('button', { class: 'tname', 'data-fk': 'team:' + tm.id, title: `Show ${tm.name}'s buzz log`, 'aria-pressed': String(logTeam === tm.id), onclick: () => openLog(logTeam === tm.id ? null : tm.id) }, h('span', {}, name), h('span', { class: 'more' }, 'log ›'))
        : h('div', { class: 'tname' }, name),
      playing ? h('div', { class: 'pts' + (tm.score < 0 ? ' neg' : '') }, formatScore(tm.score)) : null,
      h('ul', {}, members.length
        ? members.map((m) => h('li', { class: (m.online ? '' : 'off') + (m.clientId === myId ? ' me' : ''), title: m.online ? '' : 'Disconnected' },
          h('span', { class: 'mname' }, (top.some((x) => x.clientId === m.clientId) ? '⭐ ' : '') + m.name + (m.clientId === myId ? ' (you)' : '')),
          playing ? money(m.total) : null))
        : h('li', { class: 'off' }, 'No players yet')));
  }));
}

function openLog(teamId) {
  logTeam = teamId;
  if ($('#logList')) $('#logList').scrollTop = 0;
  render();
  if (teamId) $('#logCard')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

/** The buzz log: everyone's, or one team's with what each member brought in. */
function renderResults() {
  const tm = teamById(logTeam);
  const list = tm ? results.filter((e) => e.teamId === tm.id) : results;
  const members = tm ? teamMembers(tm).sort((a, b) => b.total - a.total) : [];
  const top = best(members);
  return h('div', { class: 'card log-card', id: 'logCard', style: { '--team': tm?.color || 'var(--line)' } },
    h('div', { class: 'log-head' }, h('h3', {}, tm ? `${tm.name} log` : 'Buzz log'),
      tm ? h('button', { class: 'sm', 'data-fk': 'all', onclick: () => openLog(null) }, 'Show all teams') : null),
    members.length ? h('ol', { class: 'rank' }, members.map((m) => h('li', {},
      h('span', { class: 'mname' }, (top.includes(m) ? '⭐ ' : '') + m.name + (m.left ? ' (left the team)' : '')),
      h('span', { class: 'muted small' }, `${m.right} right, ${m.wrong} wrong`),
      money(m.total)))) : null,
    h('div', { class: 'log-list', id: 'logList' }, list.length ? list.map((e) => h('div', { class: 'entry', style: { '--team': e.color } },
      h('div', { class: 'line' },
        h('span', { class: 'mname' }, h('b', {}, e.name || e.teamName), e.dd ? ' · Daily Double' : tm ? '' : ` · ${e.teamName}`),
        money(e.amount, e.correct == null ? 'Not judged' : formatDelta(e.amount))),
      h('div', { class: 'small' }, h('span', { class: 'muted' }, e.clue), e.answer ? h('span', { class: 'ans' }, ' → ' + e.answer) : null)))
      : h('div', { class: 'muted small' }, tm ? 'Nobody on this team has answered yet.' : 'Buzzes and what they earned or cost will appear here.')));
}

function renderBoard() {
  const cats = state.categories || [];
  const rows = Math.max(0, ...cats.map((c) => c.clues.length));
  return h('div', { class: 'pboard' },
    h('div', { class: 'pround' }, state.roundName),
    h('div', { class: 'board', style: { '--cols': cats.length } },
      cats.map((c) => h('div', { class: 'cat' }, c.name)),
      Array.from({ length: rows }, (_, ri) => cats.map((cat) => {
        const q = cat.clues[ri];
        return h('div', { class: 'cell' + (!q || q.used ? ' used' : '') }, cellText(q));
      }))));
}

function buzzerState() {
  const t = myTeam();
  const c = state?.clue;
  if (!state) return ['armed', 'WAIT', 'Connecting…', true];
  if (!t) return ['armed', 'NO TEAM', state.settings.assignMode === 'choose' ? 'Pick a team above' : 'Waiting for the host to assign you', true];
  if (state.phase !== 'clue' || !c) return ['armed', 'WAIT', state.phase === 'lobby' ? 'The game will start soon' : 'Waiting for a clue', true];
  if (c.dd) return ['other', 'DAILY DOUBLE', `${teamById(c.ddTeam)?.name || 'One team'} plays this clue`, true];
  if (c.stage === 'answer') return ['armed', '—', '', true];
  if (c.lockedTeams.includes(t.id)) return ['locked', 'LOCKED OUT', 'Your team already tried this one', true];
  if (c.stage === 'ready') return ['armed', 'WAIT', 'The host is about to read the clue', true];
  if (c.stage === 'paused') return ['armed', 'WAIT', 'The host will resume the clue', true];
  if (c.stage === 'reading') {
    if (pendingBuzz === c.key) return ['open', '…', 'Sending', true];
    return ['open', 'BUZZ!', 'Only if you know it: a wrong answer costs points', false];
  }
  if (c.stage === 'buzzed' && c.winner) {
    if (c.winner.clientId === myId) return ['won', "YOU'RE IN!", 'Say your answer', true];
    if (c.winner.teamId === t.id) return ['won', c.winner.name.toUpperCase(), 'Your teammate buzzed in', true];
    return ['other', c.winner.name.toUpperCase(), `${teamById(c.winner.teamId)?.name} buzzed first`, true];
  }
  if (c.stage === 'timeout') return ['other', "TIME'S UP", '', true];
  return ['armed', 'WAIT', '', true];
}

function renderBuzzer() {
  const [cls, label, sub, disabled] = buzzerState();
  const b = $('#buzz');
  b.className = 's-' + cls;
  b.disabled = disabled;
  b.replaceChildren(label, sub ? h('span', { class: 'sub' }, sub) : '');
}

function pressBuzz() {
  if (!state || $('#buzz').disabled) return;
  const c = state.clue;
  if (!c) return;
  if (!client.send({ t: 'buzz' })) { toast('Not connected'); return; }
  navigator.vibrate?.(25);
  if (c.stage === 'reading') { pendingBuzz = c.key; renderBuzzer(); }
}

$('#buzz').addEventListener('pointerdown', (e) => { e.preventDefault(); pressBuzz(); });
document.addEventListener('keydown', (e) => {
  if ($('#play').hidden || e.repeat || e.target.closest?.('input, textarea, select')) return;
  // With the buzzer closed, let the keys work the other buttons on the page.
  if ($('#buzz').disabled && e.target.closest?.('button, a')) return;
  if (e.code === 'Space' || e.key === 'Enter') { e.preventDefault(); pressBuzz(); }
});
$('#muteBtn').onclick = () => {
  muted = !muted;
  store.set(localStorage, 'bb-muted', muted ? '1' : '0');
  stage.unlock();
  render();
};

/** Advance the streaming clue text and the timer bars. */
function tick() {
  const c = state?.clue;
  if (c?.text != null) updateStream($('#pClueText'), c.text, clock.shown());
  updateTimerBars(clock.timers());
}

setInterval(() => {
  tick();
}, 100);

// Auto-rejoin after a page reload.
const rejoin = store.get(sessionStorage, 'bb-joined');
if (rejoin && rejoin === normCode(params.get('room') || rejoin) && nameInput.value) {
  join(rejoin, nameInput.value);
}
