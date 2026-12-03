// App controller: screens, game flow, and wiring between engine, board and network.

import {
  DARK, LIGHT, PIECES_PER_SIDE, opposite, newGame, legalMoves, applyMove,
  findMove, resign, countPieces, isValidState, replayGame,
} from './rules.js';
import { BoardView } from './board.js';
import { colorName, setTheme, renderSwatches } from './themes.js';
import { sfx, unlockAudio, isMuted, setMuted } from './sound.js';
import { confetti, stopConfetti } from './fx.js';
import { HostNet, GuestNet, makeCode, normalizeCode, netAvailable } from './net.js';

const $ = (id) => document.getElementById(id);
const HOST_KEY = 'ckrs-host';
const CLIENT_KEY = 'ckrs-client';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const session = {
  get(key) {
    try { return JSON.parse(sessionStorage.getItem(key)); } catch { return null; }
  },
  set(key, value) {
    try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
  },
  del(key) {
    try { sessionStorage.removeItem(key); } catch { /* storage unavailable */ }
  },
};

const app = {
  mode: null, // 'local' | 'host' | 'guest'
  net: null,
  code: null,
  state: null,
  myColor: null, // null in local mode
  hostColor: DARK,
  guestId: null,
  rematch: { host: false, guest: false },
  peerOnline: false,
  everConnected: false,
  synced: false,
  shownResult: null,
  skipCelebrate: null,
  replay: null, // { states, moves, ply, playing, speed, timer } while watching a replay
  visuals: Promise.resolve(),
  gen: 0,
  memClientId: null,
};

const board = new BoardView($('board'), {
  onMove: onBoardMove,
  onSelect: () => sfx.select(),
  onInvalid: () => {
    sfx.invalid();
    if (board.mustCapture) toast('A capture is available. You must take it!');
  },
  onStep: ({ capture }) => (capture ? sfx.capture() : sfx.move()),
  onCrown: () => sfx.king(),
});

// ---------------------------------------------------------------- helpers

const isOnline = () => app.mode === 'host' || app.mode === 'guest';
const myRole = () => (app.mode === 'host' ? 'host' : 'guest');
const theirRole = () => (app.mode === 'host' ? 'guest' : 'host');
const bottomColor = () => (app.mode === 'local' ? DARK : app.myColor || LIGHT);

function clientId() {
  try {
    let id = localStorage.getItem(CLIENT_KEY);
    if (!id) {
      id = makeCode(16);
      localStorage.setItem(CLIENT_KEY, id);
    }
    return id;
  } catch {
    return (app.memClientId ||= makeCode(16));
  }
}

function replaceHash(hash) {
  history.replaceState(null, '', hash ? `#${hash}` : location.pathname + location.search);
}

function inviteLink() {
  return `${location.origin}${location.pathname}${location.search}#join=${app.code}`;
}

// Visual work (animations, re-renders) runs strictly in order.
function queue(fn) {
  const gen = app.gen;
  app.visuals = app.visuals
    .then(() => (gen === app.gen ? fn() : undefined))
    .catch((e) => console.error(e));
  return app.visuals;
}

const refreshSoon = () => queue(refresh);

function canAct() {
  const s = app.state;
  if (!s || s.result) return false;
  if (app.mode === 'local') return true;
  return app.peerOnline && s.turn === app.myColor;
}

function sameState(a, b) {
  return (
    a.id === b.id && a.turn === b.turn && a.history.length === b.history.length &&
    JSON.stringify(a.board) === JSON.stringify(b.board) &&
    JSON.stringify(a.result) === JSON.stringify(b.result)
  );
}

// ---------------------------------------------------------------- UI bits

let toastTimer = 0;
function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
}

function showBanner(text) {
  const b = $('banner');
  b.innerHTML = `<span class="spinner small"></span><span>${esc(text)}</span>`;
  b.hidden = false;
}

const hideBanner = () => { $('banner').hidden = true; };

function confirmDialog(title, text, okLabel) {
  const d = $('confirm');
  if (typeof d.showModal !== 'function') return Promise.resolve(window.confirm(`${title}\n\n${text}`));
  $('confirm-title').textContent = title;
  $('confirm-text').textContent = text;
  $('confirm-ok').textContent = okLabel;
  d.returnValue = '';
  d.showModal();
  return new Promise((resolve) => d.addEventListener('close', () => resolve(d.returnValue === 'ok'), { once: true }));
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* unsupported */ }
    ta.remove();
    return ok;
  }
}

function showScreen(name) {
  $('lobby').hidden = name !== 'lobby';
  $('game').hidden = name !== 'game';
}

function showLobby(error = '') {
  showScreen('lobby');
  const e = $('lobby-error');
  e.textContent = error;
  e.hidden = !error;
}

// The invite overlay doubles as the "connecting" and fatal error card.
function showInvite(kind, { title = '', text = '' } = {}) {
  const body = $('invite-body');
  if (kind === 'waiting') {
    const canShare = typeof navigator.share === 'function';
    body.innerHTML = `
      <h2>Invite a friend</h2>
      <p class="muted">Send them this link. The game starts as soon as they open it.</p>
      <div class="link-row">
        <input class="input" id="invite-link" readonly value="${esc(inviteLink())}" aria-label="Invite link">
        <button class="btn primary" type="button" id="btn-copy">Copy</button>
      </div>
      <div class="code-line">or share the code <strong class="code">${esc(app.code)}</strong></div>
      ${canShare ? '<button class="btn ghost small" type="button" id="btn-share">Share…</button>' : ''}
      <div class="waiting"><span class="spinner"></span>Waiting for your friend to join…</div>`;
    $('invite-link').addEventListener('focus', (e) => e.target.select());
    $('btn-copy').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      if (await copyText(inviteLink())) {
        btn.textContent = 'Copied!';
        toast('Link copied. Send it to your friend!');
        setTimeout(() => { btn.textContent = 'Copy'; }, 1600);
      } else {
        $('invite-link').select();
        toast('Press Ctrl/Cmd+C to copy the link');
      }
    });
    $('btn-share')?.addEventListener('click', () => {
      navigator.share({ title: 'Checkers', text: "Let's play checkers!", url: inviteLink() }).catch(() => {});
    });
  } else if (kind === 'error') {
    body.innerHTML = `
      <div class="error-icon" aria-hidden="true">!</div>
      <h2>${esc(title)}</h2>
      <p class="muted">${esc(text)}</p>
      <div class="row">
        ${app.mode === 'guest' ? '<button class="btn primary" type="button" id="btn-retry">Try again</button>' : ''}
        <button class="btn ghost" type="button" id="btn-back">Back to lobby</button>
      </div>`;
    $('btn-retry')?.addEventListener('click', () => {
      const code = app.code;
      teardown();
      startGuest(code);
    });
    $('btn-back').addEventListener('click', () => {
      teardown();
      showLobby();
    });
  } else {
    const label = kind === 'joining' ? `Joining game <strong class="code">${esc(app.code)}</strong>…` : 'Opening game room…';
    body.innerHTML = `<div class="waiting big"><span class="spinner"></span><span>${label}</span></div>`;
  }
  $('overlay-invite').hidden = false;
}

const hideInvite = () => { $('overlay-invite').hidden = true; };

// ---------------------------------------------------------------- rendering

function miniPieces(color, n) {
  return Array.from({ length: n }, () => `<span class="mini ${color}"></span>`).join('');
}

function fillCard(el, color) {
  const s = viewState();
  const opp = opposite(color);
  const left = countPieces(s, color);
  const kings = s.board.filter((p) => p?.color === color && p.king).length;
  const captured = PIECES_PER_SIDE - countPieces(s, opp);
  const detail = `${left} ${left === 1 ? 'piece' : 'pieces'}${kings ? ` · ${kings} ${kings === 1 ? 'king' : 'kings'}` : ''}`;

  const local = app.mode === 'local';
  const mine = color === app.myColor;
  const name = local ? colorName(color) : mine ? 'You' : 'Friend';
  const sub = local ? detail : `${colorName(color)} · ${detail}`;
  const presence = local || mine
    ? ''
    : `<span class="presence${app.peerOnline ? ' on' : ''}" title="${app.peerOnline ? 'Online' : 'Offline'}"></span>`;
  const active = !s.result && s.turn === color && (app.replay || !isOnline() || app.peerOnline);
  el.className = `player-card${active ? ' active' : ''}`;
  el.innerHTML = `
    <span class="chip ${color}"></span>
    <div class="who">
      <div class="name">${esc(name)}${presence}${active ? '<span class="turn-tag">to move</span>' : ''}</div>
      <div class="sub">${esc(sub)}</div>
    </div>
    <div class="captured" title="${captured} captured" aria-label="${captured} captured">
      <span class="minis">${miniPieces(opp, captured)}</span>
    </div>`;
}

function renderPlayers() {
  const bottom = bottomColor();
  fillCard($('card-bottom'), bottom);
  fillCard($('card-top'), opposite(bottom));
}

function renderHistory() {
  const h = app.state.history;
  const ol = $('history');
  if (!h.length) {
    ol.innerHTML = `<li class="empty">No moves yet. ${esc(colorName(DARK))} moves first.</li>`;
    return;
  }
  const current = app.replay ? app.replay.ply - 1 : h.length - 1;
  const rows = [];
  for (let i = 0; i < h.length; i += 2) {
    const cell = (entry, idx) =>
      entry
        ? `<span class="mv ${entry.color}${idx === current ? ' latest' : ''}" data-i="${idx}">${esc(entry.notation)}</span>`
        : '<span class="mv"></span>';
    rows.push(`<li><span class="num">${i / 2 + 1}.</span>${cell(h[i], i)}${cell(h[i + 1], i + 1)}</li>`);
  }
  ol.innerHTML = rows.join('');
  ol.classList.toggle('clickable', !!app.state.result);
  if (!app.replay) {
    ol.scrollTop = ol.scrollHeight;
    return;
  }
  // Keep the replayed move visible without scrolling the page itself.
  const el = ol.querySelector('.latest');
  if (!el) {
    ol.scrollTop = 0;
    return;
  }
  const a = el.getBoundingClientRect();
  const b = ol.getBoundingClientRect();
  if (a.top < b.top) ol.scrollTop += a.top - b.top - 8;
  else if (a.bottom > b.bottom) ol.scrollTop += a.bottom - b.bottom + 8;
}

function renderStatus(moves) {
  const el = $('status');
  if (app.replay) {
    const r = app.replay;
    el.className = 'status replay';
    el.innerHTML = `<span class="dot ${viewState().turn}"></span><span class="text">Replay · move ${r.ply} of ${r.moves.length}</span>`;
    return;
  }
  const s = app.state;
  let text;
  let tone = '';
  const mine = app.mode === 'local' || s.turn === app.myColor;
  if (s.result) {
    text = 'Game over';
    tone = 'over';
  } else if (isOnline() && !app.peerOnline) {
    text = app.everConnected ? 'Waiting for your friend…' : 'Waiting for your friend to join';
    tone = 'wait';
  } else if (app.mode === 'local') {
    text = `${colorName(s.turn)} to move`;
  } else {
    text = mine ? 'Your turn' : "Friend's turn";
    tone = mine ? 'mine' : 'theirs';
  }
  const must = mine && moves[0]?.captures.length > 0;
  el.className = `status ${tone}`;
  el.innerHTML = `<span class="dot ${s.result ? '' : s.turn}"></span><span class="text">${esc(text)}</span>${must ? '<span class="must-tag">Capture!</span>' : ''}`;
}

function rematchUi() {
  if (app.mode === 'local') return { label: 'Play again', disabled: false, note: '' };
  if (!app.peerOnline) return { label: 'Rematch', disabled: true, note: 'Your friend is offline.' };
  if (app.rematch[myRole()]) return { label: 'Waiting for friend…', disabled: true, note: '' };
  if (app.rematch[theirRole()]) return { label: 'Accept rematch', disabled: false, note: 'Your friend wants a rematch!' };
  return { label: 'Rematch', disabled: false, note: '' };
}

function renderActions() {
  const s = app.state;
  const resignBtn = $('btn-resign');
  resignBtn.disabled = !!s.result || (isOnline() && !app.peerOnline);
  resignBtn.hidden = !!s.result;
  const canReplay = !!s.result && s.history.length > 0;
  $('btn-replay').hidden = !canReplay || !!app.replay;
  $('btn-result-replay').hidden = !canReplay;
  const re = $('btn-rematch');
  re.hidden = !s.result;
  if (s.result) {
    const ui = rematchUi();
    re.textContent = ui.label;
    re.disabled = ui.disabled;
  }
}

function outcome(result) {
  if (!result.winner) return 'draw';
  if (app.mode === 'local') return 'win';
  return result.winner === app.myColor ? 'win' : 'lose';
}

function reasonText(result) {
  const s = app.state;
  const local = app.mode === 'local';
  if (result.reason === 'draw-40') return '40 moves each without a capture or a man moving.';
  const loser = opposite(result.winner);
  const isMe = !local && loser === app.myColor;
  if (result.reason === 'resign') {
    if (local) return `${colorName(loser)} resigned.`;
    return isMe ? 'You resigned.' : 'Your friend resigned.';
  }
  if (countPieces(s, loser) === 0) {
    if (local) return `Every ${colorName(loser)} piece was captured.`;
    return isMe ? 'All your pieces were captured.' : "All of your friend's pieces were captured.";
  }
  if (local) return `${colorName(loser)} has no legal moves left.`;
  return isMe ? 'You have no legal moves left.' : 'Your friend has no legal moves left.';
}

const ICONS = {
  win: '<svg viewBox="0 0 64 64"><path d="M9 44 5 17l15 12L32 8l12 21 15-12-4 27Z"/><rect x="9" y="48" width="46" height="8" rx="2.5"/></svg>',
  lose: '<svg viewBox="0 0 64 64"><path d="M16 58V8M16 10h30l-6 10 6 10H16" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  draw: '<svg viewBox="0 0 64 64"><circle cx="22" cy="32" r="14"/><circle cx="42" cy="32" r="14" opacity=".55"/></svg>',
};

function fillResult() {
  const r = app.state.result;
  const o = outcome(r);
  let title;
  if (app.mode === 'local') title = r.winner ? `${colorName(r.winner)} wins!` : "It's a draw";
  else title = { win: 'You win!', lose: 'You lost', draw: "It's a draw" }[o];
  $('result-icon').innerHTML = ICONS[o];
  $('result-icon').className = `result-icon ${o}`;
  $('result-title').textContent = title;
  $('result-reason').textContent = reasonText(r);
  const ui = rematchUi();
  const btn = $('btn-result-rematch');
  btn.textContent = ui.label;
  btn.disabled = ui.disabled;
  $('result-note').textContent = ui.note;
  $('result-note').hidden = !ui.note;
}

function celebrate(o) {
  if (o === 'win') {
    sfx.win();
    confetti($('confetti'));
  } else if (o === 'lose') sfx.lose();
  else sfx.draw();
}

function updateResult() {
  const s = app.state;
  const overlay = $('overlay-result');
  if (!s.result) {
    overlay.hidden = true;
    return;
  }
  fillResult();
  if (app.shownResult !== s.id) {
    app.shownResult = s.id;
    overlay.hidden = false;
    if (app.skipCelebrate !== s.id) celebrate(outcome(s.result));
  }
}

function refresh() {
  if (!app.state) return;
  const moves = legalMoves(app.state); // empty once the game is over
  renderPlayers();
  renderHistory();
  renderStatus(moves);
  renderActions();
  renderReplayBar();
  const act = !app.replay && canAct();
  board.setInteraction({ moves: act ? moves : [], enabled: act });
  if (!app.replay) updateResult();
}

function renderFull({ deal = false } = {}) {
  if (app.replay) exitReplay({ render: false });
  board.setOrientation(bottomColor());
  board.render(app.state, { deal });
  board.setLastMove(app.state.history[app.state.history.length - 1]?.path);
  refresh();
}

function dealNewGame() {
  queue(() => {
    stopConfetti($('confetti'));
    renderFull({ deal: true });
  });
  sfx.notify();
}

async function playMove(move, opts = {}) {
  board.setInteraction({});
  const ok = await board.animateMove(move, opts);
  if (!ok) {
    renderFull();
    return;
  }
  board.setLastMove(move.path);
  refresh();
}

// ---------------------------------------------------------------- replay

const REPLAY_DELAY_MS = { 1: 900, 2: 450 };

// The position the board is showing: the replay's, or the live game's.
function viewState() {
  return app.replay ? app.replay.states[app.replay.ply] : app.state;
}

function startReplay(ply, { autoplay = false } = {}) {
  const s = app.state;
  if (!s?.result || !s.history.length) return;
  if (!app.replay) {
    const { states, moves } = replayGame(s.history);
    app.replay = { states, moves, ply: moves.length, playing: false, speed: 1, timer: 0 };
  }
  $('overlay-result').hidden = true;
  stopConfetti($('confetti'));
  replayPause();
  replayGoto(ply);
  if (autoplay) replayPlay(500);
}

// Moves the replay to `ply`. A single step forward is animated; anything else snaps.
function replayGoto(ply, { animate = false } = {}) {
  const r = app.replay;
  if (!r) return Promise.resolve();
  ply = Math.max(0, Math.min(r.moves.length, ply));
  if (animate && ply === r.ply + 1) {
    const move = r.moves[r.ply];
    r.ply = ply;
    renderReplayBar();
    return queue(async () => {
      if (app.replay !== r) return;
      board.setInteraction({});
      if (!(await board.animateMove(move))) board.render(r.states[ply]);
      board.setLastMove(move.path);
      refresh();
    });
  }
  r.ply = ply;
  renderReplayBar();
  return queue(() => {
    if (app.replay !== r) return;
    board.render(r.states[r.ply]);
    board.setLastMove(r.ply ? r.moves[r.ply - 1].path : null);
    refresh();
  });
}

function replayStep(delta) {
  const r = app.replay;
  if (!r) return;
  replayPause();
  replayGoto(r.ply + delta, { animate: delta === 1 });
}

function replayPlay(firstDelay) {
  const r = app.replay;
  if (!r) return;
  if (r.ply >= r.moves.length) replayGoto(0);
  r.playing = true;
  renderReplayBar();
  scheduleReplayStep(firstDelay);
}

function scheduleReplayStep(delay) {
  const r = app.replay;
  if (!r?.playing) return;
  clearTimeout(r.timer);
  r.timer = setTimeout(async () => {
    if (app.replay !== r || !r.playing) return;
    await replayGoto(r.ply + 1, { animate: true });
    if (app.replay !== r || !r.playing) return;
    if (r.ply >= r.moves.length) replayPause();
    else scheduleReplayStep();
  }, delay ?? REPLAY_DELAY_MS[r.speed]);
}

function replayJump(ply) {
  replayPause();
  replayGoto(ply);
}

function replayToggle() {
  if (app.replay?.playing) replayPause();
  else replayPlay(0);
}

const watchReplay = () => startReplay(0, { autoplay: true });

function replayPause() {
  const r = app.replay;
  if (!r) return;
  r.playing = false;
  clearTimeout(r.timer);
  renderReplayBar();
}

function exitReplay({ render = true } = {}) {
  const r = app.replay;
  if (!r) return;
  clearTimeout(r.timer);
  app.replay = null;
  renderReplayBar();
  if (render) queue(() => renderFull());
}

function renderReplayBar() {
  const r = app.replay;
  $('replay-bar').hidden = !r;
  if (!r) return;
  const n = r.moves.length;
  $('rp-count').textContent = `Move ${r.ply} / ${n}`;
  const slider = $('rp-slider');
  slider.max = String(n);
  slider.value = String(r.ply);
  $('rp-start').disabled = $('rp-prev').disabled = r.ply === 0;
  $('rp-next').disabled = $('rp-end').disabled = r.ply === n;
  const play = $('rp-play');
  play.classList.toggle('playing', r.playing);
  play.setAttribute('aria-label', r.playing ? 'Pause' : 'Play');
  play.title = r.playing ? 'Pause (Space)' : 'Play (Space)';
  $('rp-speed').textContent = `${r.speed}×`;
}

// ---------------------------------------------------------------- game actions

function onBoardMove(move, opts) {
  const s = app.state;
  const legal = canAct() ? findMove(s, move.path) : null;
  if (!legal) {
    queue(() => renderFull());
    return;
  }
  const ply = s.history.length;
  app.state = applyMove(s, legal);
  if (app.mode === 'host') {
    persistHost();
    sendSync();
  } else if (app.mode === 'guest') {
    app.net.send({ type: 'move', path: legal.path, ply });
  }
  queue(() => playMove(legal, opts));
}

function newRound() {
  if (app.mode === 'host') {
    app.hostColor = opposite(app.hostColor);
    app.myColor = app.hostColor;
  }
  exitReplay({ render: false });
  app.state = newGame();
  app.rematch = { host: false, guest: false };
  if (app.mode === 'host') {
    persistHost();
    sendSync();
  }
  dealNewGame();
  toast(app.mode === 'local' ? `New game. ${colorName(DARK)} moves first.` : `New game! You're playing ${colorName(app.myColor)}.`);
}

function requestRematch() {
  if (!app.state?.result) return;
  if (app.mode === 'local') {
    newRound();
  } else if (app.mode === 'host') {
    app.rematch.host = true;
    checkRematch();
  } else if (app.mode === 'guest' && app.peerOnline) {
    app.rematch.guest = true;
    app.net.send({ type: 'rematch' });
    refreshSoon();
  }
}

function checkRematch() {
  if (app.rematch.host && app.rematch.guest) {
    newRound();
    return;
  }
  persistHost();
  sendSync();
  refreshSoon();
}

async function onResign() {
  if (!app.state || app.state.result) return;
  const local = app.mode === 'local';
  const ok = await confirmDialog(
    'Resign this game?',
    local ? `${colorName(app.state.turn)} will forfeit the game.` : 'Your friend will win this game.',
    'Resign',
  );
  if (!ok || !app.state || app.state.result) return;
  if (local) {
    app.state = resign(app.state, app.state.turn);
  } else if (app.mode === 'host') {
    app.state = resign(app.state, app.myColor);
    persistHost();
    sendSync();
  } else {
    app.net.send({ type: 'resign' }); // the host replies with the final state
    return;
  }
  refreshSoon();
}

async function onLeave() {
  if (app.mode) {
    const s = app.state;
    const text = {
      host: 'This closes the game room. Your friend will be disconnected.',
      guest: 'You can rejoin later with the same link while your friend keeps their page open.',
      local: 'The current game will be lost.',
    }[app.mode];
    const needsConfirm = isOnline() ? app.everConnected || app.mode === 'guest' : s && !s.result && s.history.length > 0;
    if (needsConfirm && !(await confirmDialog('Leave the game?', text, 'Leave'))) return;
  }
  teardown();
  showLobby();
}

function teardown() {
  app.gen++;
  app.visuals = Promise.resolve();
  app.net?.destroy();
  clearTimeout(app.replay?.timer);
  Object.assign(app, {
    mode: null, net: null, code: null, state: null, myColor: null, hostColor: DARK, guestId: null,
    rematch: { host: false, guest: false }, peerOnline: false, everConnected: false, synced: false,
    shownResult: null, skipCelebrate: null, replay: null,
  });
  renderReplayBar();
  session.del(HOST_KEY);
  replaceHash('');
  hideBanner();
  hideInvite();
  $('overlay-result').hidden = true;
  stopConfetti($('confetti'));
  board.setInteraction({});
}

// ---------------------------------------------------------------- local

function startLocal() {
  teardown();
  app.mode = 'local';
  app.state = newGame();
  showScreen('game');
  renderFull({ deal: true });
}

// ---------------------------------------------------------------- host

function persistHost() {
  if (app.mode !== 'host') return;
  session.set(HOST_KEY, {
    code: app.code, state: app.state, hostColor: app.hostColor, rematch: app.rematch,
    guestId: app.guestId, everConnected: app.everConnected,
  });
}

function sendSync() {
  if (app.mode !== 'host') return;
  app.net?.send({ type: 'sync', state: app.state, guestColor: opposite(app.hostColor), rematch: app.rematch });
}

// PeerJS comes from a CDN; without it online play can't start.
function requireNet() {
  if (netAvailable()) return true;
  showLobby("Couldn't load the online play library. Check your internet connection and reload the page.");
  return false;
}

function startHost(saved = null) {
  if (!requireNet()) return;
  teardown();
  app.mode = 'host';
  app.code = saved?.code || makeCode();
  app.hostColor = saved?.hostColor === LIGHT ? LIGHT : DARK;
  app.myColor = app.hostColor;
  app.state = saved ? saved.state : newGame();
  app.rematch = { host: !!saved?.rematch?.host, guest: !!saved?.rematch?.guest };
  app.everConnected = !!saved?.everConnected;
  app.guestId = saved?.guestId || null;
  app.skipCelebrate = saved?.state.result ? saved.state.id : null;
  replaceHash(`host=${app.code}`);
  persistHost();
  showScreen('game');
  renderFull({ deal: !saved });
  if (app.everConnected) showBanner('Reopening the game room…');
  else showInvite('opening');
  connectHost(!!saved);
}

function connectHost(resume) {
  app.net = new HostNet({
    code: app.code, guestId: app.guestId, resume, onStatus: onHostStatus, onMessage: onHostMessage,
  });
}

function onHostStatus(status, info) {
  if (info.guestId) app.guestId = info.guestId;
  switch (status) {
    case 'opening':
      if (!app.everConnected) showInvite('opening');
      break;
    case 'waiting':
      app.peerOnline = false;
      if (app.everConnected) {
        hideInvite();
        showBanner('Your friend disconnected. Waiting for them to come back…');
      } else {
        hideBanner();
        showInvite('waiting');
      }
      persistHost();
      refreshSoon();
      break;
    case 'connected':
      if (!app.peerOnline) {
        app.peerOnline = true;
        toast(app.everConnected ? 'Your friend is back!' : 'Your friend joined. Good luck!');
        sfx.notify();
      }
      app.everConnected = true;
      hideInvite();
      hideBanner();
      persistHost();
      sendSync();
      refreshSoon();
      break;
    case 'reconnecting':
      if (!app.peerOnline) showBanner('Lost connection to the game server. Reconnecting…');
      break;
    case 'error':
      if (info.code === 'taken' && !app.everConnected && app.state.history.length === 0) {
        // Code collision on a brand-new room: just pick another code.
        app.net.destroy();
        app.code = makeCode();
        replaceHash(`host=${app.code}`);
        persistHost();
        connectHost(false);
      } else {
        showNetError(info.code);
      }
      break;
  }
}

function onHostMessage(msg) {
  const s = app.state;
  const guestColor = opposite(app.hostColor);
  switch (msg.type) {
    case 'move': {
      const move = !s.result && s.turn === guestColor && msg.ply === s.history.length ? findMove(s, msg.path) : null;
      if (!move) {
        sendSync(); // out of date or illegal: resend the truth
        return;
      }
      app.state = applyMove(s, move);
      persistHost();
      sendSync();
      queue(() => playMove(move));
      break;
    }
    case 'resign':
      if (s.result) return;
      app.state = resign(s, guestColor);
      persistHost();
      sendSync();
      refreshSoon();
      break;
    case 'rematch':
      if (!s.result || app.rematch.guest) return;
      app.rematch.guest = true;
      if (!app.rematch.host) {
        toast('Your friend wants a rematch!');
        sfx.notify();
      }
      checkRematch();
      break;
  }
}

// ---------------------------------------------------------------- guest

function startGuest(code) {
  if (!requireNet()) return;
  teardown();
  app.mode = 'guest';
  app.code = code;
  replaceHash(`join=${code}`);
  showScreen('game');
  // Placeholder board until the host's state arrives.
  board.setOrientation(LIGHT);
  board.render(newGame());
  board.setLastMove(null);
  for (const id of ['card-top', 'card-bottom', 'status', 'history']) $(id).innerHTML = '';
  $('btn-resign').disabled = true;
  $('btn-rematch').hidden = true;
  showInvite('joining');
  app.net = new GuestNet({ code, clientId: clientId(), onStatus: onGuestStatus, onMessage: onGuestMessage });
}

function onGuestStatus(status, info) {
  switch (status) {
    case 'connecting':
      if (!app.synced) showInvite('joining');
      break;
    case 'connected':
      if (app.synced && !app.peerOnline) {
        toast('Reconnected!');
        sfx.notify();
      }
      app.peerOnline = app.synced;
      hideBanner();
      refreshSoon();
      break;
    case 'reconnecting':
      app.peerOnline = false;
      if (app.synced) showBanner('Connection lost. Reconnecting…');
      refreshSoon();
      break;
    case 'error':
      showNetError(info.code);
      break;
  }
}

function onGuestMessage(msg) {
  if (msg.type === 'sync') handleSync(msg);
}

function handleSync(msg) {
  const incoming = msg.state;
  if (!isValidState(incoming) || (msg.guestColor !== DARK && msg.guestColor !== LIGHT)) return;
  const local = app.state;
  const hadRematchRequest = app.rematch.host;
  app.rematch = { host: !!msg.rematch?.host, guest: !!msg.rematch?.guest };
  app.myColor = msg.guestColor;
  app.peerOnline = true;

  if (!app.synced) {
    app.synced = true;
    app.everConnected = true;
    app.state = incoming;
    app.skipCelebrate = incoming.result ? incoming.id : null;
    hideInvite();
    hideBanner();
    toast(`Connected! You're playing ${colorName(app.myColor)}.`);
    sfx.notify();
    queue(() => renderFull({ deal: incoming.history.length === 0 }));
    return;
  }

  if (incoming.id !== local.id) {
    // Rematch started.
    exitReplay({ render: false });
    app.state = incoming;
    dealNewGame();
    toast(`New game! You're playing ${colorName(app.myColor)}.`);
    return;
  }

  if (!hadRematchRequest && app.rematch.host && incoming.result) {
    toast('Your friend wants a rematch!');
    sfx.notify();
  }

  if (sameState(local, incoming)) {
    app.state = incoming;
    refreshSoon();
    return;
  }

  // The friend made one move: animate it.
  if (!local.result && incoming.history.length === local.history.length + 1) {
    const last = incoming.history[incoming.history.length - 1];
    const move = findMove(local, last.path);
    if (move && sameState(applyMove(local, move), incoming)) {
      app.state = incoming;
      queue(() => playMove(move));
      return;
    }
  }

  // Anything else (resignation, rejected move, missed updates): snap to the host's state.
  app.state = incoming;
  queue(() => renderFull());
}

// ---------------------------------------------------------------- errors

function showNetError(code) {
  const errors = {
    'not-found': ["Couldn't find that game", 'Double-check the code, or ask your friend for a fresh link. They need to keep their game page open.'],
    full: ['This game is full', 'Two players are already in this game. Ask your friend to create a new one.'],
    version: ['Version mismatch', 'You and your friend have different versions of the game. Both of you should reload the page.'],
    taken: ["Couldn't reopen your game room", 'Please start a new game from the lobby.'],
    browser: ['Browser not supported', 'Your browser does not support peer-to-peer connections. Try a recent Chrome, Firefox, Safari or Edge.'],
  };
  const [title, text] = errors[code] || ['Connection problem', 'Something went wrong while connecting. Please try again.'];
  hideBanner();
  app.peerOnline = false;
  $('overlay-result').hidden = true;
  board.setInteraction({});
  showInvite('error', { title, text });
}

// ---------------------------------------------------------------- routing & wiring

function route() {
  const params = new URLSearchParams(location.hash.slice(1));
  const join = normalizeCode(params.get('join'));
  const host = normalizeCode(params.get('host'));
  if (join) {
    startGuest(join);
    return;
  }
  if (host) {
    const saved = session.get(HOST_KEY);
    if (saved?.code === host && isValidState(saved.state)) {
      startHost(saved);
      return;
    }
  }
  teardown();
  showLobby();
}

function updateSoundButton() {
  const btn = $('btn-sound');
  const muted = isMuted();
  btn.classList.toggle('muted', muted);
  btn.setAttribute('aria-pressed', String(!muted));
  btn.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
  btn.title = muted ? 'Sound off' : 'Sound on';
}

function wire() {
  $('btn-host').addEventListener('click', () => startHost());
  $('btn-local').addEventListener('click', startLocal);
  $('join-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = $('join-code').value.trim();
    const fromLink = raw.match(/join=([A-Za-z0-9]+)/);
    const code = normalizeCode(fromLink ? fromLink[1] : raw);
    if (code.length < 4) {
      showLobby('Enter the code your friend sent you (or paste their link).');
      $('join-code').focus();
      return;
    }
    startGuest(code);
  });
  $('join-code').addEventListener('input', (e) => {
    $('lobby-error').hidden = true;
    if (!e.target.value.includes('/')) e.target.value = e.target.value.toUpperCase();
  });

  $('btn-leave').addEventListener('click', onLeave);
  $('btn-resign').addEventListener('click', onResign);
  $('btn-rematch').addEventListener('click', requestRematch);
  $('btn-result-rematch').addEventListener('click', requestRematch);
  $('btn-result-view').addEventListener('click', () => { $('overlay-result').hidden = true; });
  $('btn-result-replay').addEventListener('click', watchReplay);
  $('btn-replay').addEventListener('click', watchReplay);
  $('history').addEventListener('click', (e) => {
    const mv = e.target.closest('.mv[data-i]');
    if (mv && app.state?.result) startReplay(Number(mv.dataset.i) + 1);
  });
  $('rp-start').addEventListener('click', () => replayJump(0));
  $('rp-prev').addEventListener('click', () => replayStep(-1));
  $('rp-next').addEventListener('click', () => replayStep(1));
  $('rp-end').addEventListener('click', () => replayJump(Infinity));
  $('rp-play').addEventListener('click', replayToggle);
  $('rp-speed').addEventListener('click', () => {
    if (!app.replay) return;
    app.replay.speed = app.replay.speed === 1 ? 2 : 1;
    renderReplayBar();
  });
  $('rp-exit').addEventListener('click', () => exitReplay());
  $('rp-slider').addEventListener('input', (e) => replayJump(Number(e.target.value)));
  $('btn-sound').addEventListener('click', () => {
    setMuted(!isMuted());
    updateSoundButton();
    if (!isMuted()) sfx.select();
  });
  updateSoundButton();

  // Board style picker: in the lobby, and in a menu on the game screen.
  const pickTheme = (id) => {
    setTheme(id);
    refreshSoon(); // side names (e.g. Black/White) follow the style
  };
  for (const el of document.querySelectorAll('[data-swatches]')) renderSwatches(el, pickTheme);
  const menu = $('theme-menu');
  const setMenu = (open) => {
    menu.hidden = !open;
    $('btn-theme').setAttribute('aria-expanded', String(open));
  };
  $('btn-theme').addEventListener('click', (e) => {
    e.stopPropagation();
    setMenu(menu.hidden);
  });
  document.addEventListener('click', (e) => {
    if (!menu.hidden && !menu.contains(e.target)) setMenu(false);
  });

  // Browsers only start audio after a user gesture.
  addEventListener('pointerdown', unlockAudio, { capture: true });
  addEventListener('keydown', (e) => {
    unlockAudio();
    if ($('game').hidden) return;
    if (e.key === 'Escape' && !menu.hidden) {
      setMenu(false);
      return;
    }
    if (app.replay && !$('confirm').open && !e.target.closest('input, textarea')) {
      const keys = {
        ArrowLeft: () => replayStep(-1),
        ArrowRight: () => replayStep(1),
        Home: () => replayJump(0),
        End: () => replayJump(Infinity),
        Escape: () => exitReplay(),
      };
      // Space on a focused button already clicks that button.
      if (e.key === ' ' && !e.target.closest('button')) keys[' '] = replayToggle;
      if (keys[e.key]) {
        e.preventDefault();
        keys[e.key]();
      }
      return;
    }
    if (e.key === 'Escape') refreshSoon();
  });

  addEventListener('hashchange', route);
  addEventListener('pagehide', () => {
    persistHost();
    app.net?.destroy(); // frees the room id quickly so a refresh can reclaim it
  });
  addEventListener('pageshow', (e) => {
    if (e.persisted) location.reload(); // restored from back/forward cache with a dead connection
  });
}

// Fades the loading screen out once fonts and scripts are in (shown for at
// least a moment so it doesn't just flash, and never longer than a few seconds).
function hideSplash() {
  const splash = $('splash');
  if (!splash) return;
  const loaded = new Promise((resolve) => {
    if (document.readyState === 'complete') resolve();
    else addEventListener('load', resolve, { once: true });
  });
  const ready = Promise.all([loaded, document.fonts?.ready]).catch(() => {});
  const timeout = new Promise((resolve) => setTimeout(resolve, 4000));
  Promise.race([ready, timeout]).then(() => {
    setTimeout(() => {
      // 1) loading board and title fade out, 2) then the background fades
      // while the start screen's card pops in (never both at once).
      splash.classList.add('leaving');
      setTimeout(() => {
        for (const el of document.querySelectorAll('.lobby-card, .card')) {
          el.style.animation = 'none';
          void el.offsetWidth;
          el.style.animation = '';
        }
        splash.classList.add('done');
        setTimeout(() => splash.remove(), 400);
      }, 250);
    }, Math.max(0, 1200 - performance.now()));
  });
}

wire();
route();
hideSplash();
