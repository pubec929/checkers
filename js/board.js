// Board rendering, selection / drag-and-drop input, and move animations.

import { DARK, LIGHT, sqToRC, rcToSq } from './rules.js';
import { burst, reducedMotion } from './fx.js';

const CROWN_SVG =
  '<svg class="crown" viewBox="0 0 64 64" aria-hidden="true">' +
  '<path d="M9 44 5 17l15 12L32 8l12 21 15-12-4 27Z"/><rect x="9" y="48" width="46" height="8" rx="2.5"/>' +
  '<circle cx="5" cy="15" r="3.5"/><circle cx="32" cy="7" r="3.5"/><circle cx="59" cy="15" r="3.5"/></svg>';

const BURST_COLORS = {
  dark: ['#3a3a42', '#55555e', '#1b1b20', '#8a8a95'],
  light: ['#e0473a', '#ff8a7a', '#a51f17', '#ffc1b5'],
};
const GOLD = ['#ffd166', '#f3a712', '#fff3c4', '#ffe08a'];
const DRAG_THRESHOLD = 6;

const div = (cls) => {
  const el = document.createElement('div');
  el.className = cls;
  return el;
};

export class BoardView {
  // hooks: onMove(move, {startHop}), onSelect(), onInvalid(), onStep({capture}), onCrown()
  constructor(el, hooks) {
    this.el = el;
    this.hooks = hooks;
    this.grid = div('grid');
    this.layer = div('pieces');
    this.fx = div('fx');
    el.replaceChildren(this.grid, this.layer, this.fx);
    this.cells = Array.from({ length: 64 }, () => this.grid.appendChild(div('cell')));

    this.flipped = false;
    this.pieces = new Map(); // square -> piece element
    this.moves = [];
    this.enabled = false;
    this.partial = []; // squares clicked so far for the move being built
    this.drag = null;
    this.animating = false;
    this.paintCells();

    el.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    el.addEventListener('pointermove', (e) => this.onPointerMove(e));
    el.addEventListener('pointerup', (e) => this.onPointerUp(e));
    el.addEventListener('pointercancel', () => this.cancelDrag());
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // ---- geometry ----

  display(sq) {
    const [r, c] = sqToRC(sq);
    return this.flipped ? [7 - r, 7 - c] : [r, c];
  }

  sqAtDisplay(dr, dc) {
    return this.flipped ? rcToSq(7 - dr, 7 - dc) : rcToSq(dr, dc);
  }

  cellOf(sq) {
    const [dr, dc] = this.display(sq);
    return this.cells[dr * 8 + dc];
  }

  transformFor(sq) {
    const [dr, dc] = this.display(sq);
    return `translate(${dc * 100}%, ${dr * 100}%)`;
  }

  sqFromEvent(e) {
    const r = this.el.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    if (x < 0 || y < 0 || x >= r.width || y >= r.height) return -1;
    return this.sqAtDisplay(Math.floor((y / r.height) * 8), Math.floor((x / r.width) * 8));
  }

  paintCells() {
    this.cells.forEach((cell, i) => {
      const sq = this.sqAtDisplay(Math.floor(i / 8), i % 8);
      cell.className = sq < 0 ? 'cell off' : 'cell play';
      cell.innerHTML = sq < 0 ? '' : `<span class="num">${sq + 1}</span>`;
    });
  }

  // The color shown at the bottom of the board.
  setOrientation(bottom) {
    const flipped = bottom === DARK;
    if (flipped === this.flipped) return;
    this.flipped = flipped;
    this.paintCells();
  }

  // ---- rendering ----

  makePiece(piece, sq) {
    const el = div(`piece ${piece.color}${piece.king ? ' king' : ''}`);
    el.innerHTML = `<div class="disc">${CROWN_SVG}</div>`;
    el.style.transform = this.transformFor(sq);
    return el;
  }

  render(state, { deal = false } = {}) {
    this.cancelDrag();
    this.partial = [];
    this.layer.replaceChildren();
    this.pieces.clear();
    state.board.forEach((p, sq) => {
      if (!p) return;
      const el = this.makePiece(p, sq);
      this.layer.append(el);
      this.pieces.set(sq, el);
    });
    if (deal && !reducedMotion()) {
      const ordered = [...this.pieces].sort((a, b) => this.display(b[0])[0] - this.display(a[0])[0]);
      ordered.forEach(([, el], i) => {
        el.querySelector('.disc').animate(
          [
            { transform: 'translateY(-70%) scale(1.35)', opacity: 0 },
            { transform: 'none', opacity: 1 },
          ],
          { duration: 420, delay: 120 + i * 22, easing: 'cubic-bezier(.2,1.4,.4,1)', fill: 'backwards' },
        );
      });
    }
    this.marks();
  }

  setLastMove(path) {
    for (const c of this.cells) c.classList.remove('last');
    if (!path?.length) return;
    this.cellOf(path[0]).classList.add('last');
    this.cellOf(path[path.length - 1]).classList.add('last');
  }

  // ---- interaction state ----

  setInteraction({ moves = [], enabled = false } = {}) {
    this.resetSelection();
    this.moves = moves;
    this.enabled = enabled && moves.length > 0;
    this.marks();
  }

  get mustCapture() {
    return this.moves.length > 0 && this.moves[0].captures.length > 0;
  }

  fromSquares() {
    return new Set(this.moves.map((m) => m.path[0]));
  }

  candidates() {
    return this.moves.filter((m) => this.partial.every((s, i) => m.path[i] === s));
  }

  targets() {
    const n = this.partial.length;
    if (!n) return new Set();
    return new Set(this.candidates().filter((m) => m.path.length > n).map((m) => m.path[n]));
  }

  marks() {
    for (const el of this.pieces.values()) el.classList.remove('movable', 'must', 'selected');
    for (const c of this.cells) c.classList.remove('target', 'capture', 'trail', 'origin', 'hover');
    if (!this.enabled) return;
    const capture = this.mustCapture;
    for (const sq of this.fromSquares()) {
      const el = this.pieces.get(sq);
      el?.classList.add('movable');
      if (capture && !this.partial.length) el?.classList.add('must');
    }
    if (!this.partial.length) return;
    this.pieces.get(this.partial[0])?.classList.add('selected');
    this.cellOf(this.partial[0]).classList.add('origin');
    for (const sq of this.partial.slice(1)) this.cellOf(sq).classList.add('trail');
    for (const sq of this.targets()) this.cellOf(sq).classList.add('target', ...(capture ? ['capture'] : []));
  }

  // Drops a half-built multi-jump: piece goes home, ghosted captures come back.
  resetSelection() {
    this.cancelDrag();
    if (this.partial.length > 1) {
      const el = this.pieces.get(this.partial[0]);
      if (el) this.glide(el, this.transformFor(this.partial[0]), 180);
    }
    for (const el of this.layer.querySelectorAll('.ghost')) el.classList.remove('ghost');
    this.partial = [];
  }

  select(sq) {
    const changed = this.partial[0] !== sq || this.partial.length !== 1;
    this.resetSelection();
    this.partial = [sq];
    this.marks();
    if (changed) this.hooks.onSelect?.();
  }

  invalid(sq) {
    this.hooks.onInvalid?.();
    const disc = this.pieces.get(sq)?.querySelector('.disc');
    if (disc && !reducedMotion()) {
      disc.animate(
        [{ translate: '0' }, { translate: '-8% 0' }, { translate: '7% 0' }, { translate: '-4% 0' }, { translate: '0' }],
        { duration: 320, easing: 'ease-out' },
      );
    }
    if (this.mustCapture) {
      for (const s of this.fromSquares()) {
        const el = this.pieces.get(s);
        if (!el) continue;
        el.classList.remove('flash');
        void el.offsetWidth; // restart the CSS animation
        el.classList.add('flash');
      }
    }
  }

  // ---- pointer input ----

  onPointerDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!this.enabled || this.animating || this.drag) return;
    const sq = this.sqFromEvent(e);
    if (sq < 0) return;
    e.preventDefault();

    if (this.partial.length && this.targets().has(sq)) {
      this.step(sq);
      return;
    }

    // Grab the selected piece where it currently stands mid multi-jump.
    if (this.partial.length > 1 && sq === this.partial[this.partial.length - 1]) {
      this.startDrag(e, this.partial[0], { reselect: false });
      return;
    }

    if (this.fromSquares().has(sq)) {
      const wasSelected = this.partial.length === 1 && this.partial[0] === sq;
      this.select(sq);
      this.startDrag(e, sq, { reselect: wasSelected });
      return;
    }

    const piece = this.pieces.get(sq);
    const ownColor = this.pieces.get(this.moves[0].path[0])?.classList.contains(DARK) ? DARK : LIGHT;
    if (piece?.classList.contains(ownColor)) this.invalid(sq);
    else if (this.partial.length) {
      this.resetSelection();
      this.marks();
    }
  }

  startDrag(e, sq, { reselect }) {
    const el = this.pieces.get(sq);
    if (!el) return;
    this.drag = { id: e.pointerId, el, sq, x0: e.clientX, y0: e.clientY, moved: false, reselect };
    try { this.el.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  }

  onPointerMove(e) {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    if (!d.moved) {
      if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < DRAG_THRESHOLD) return;
      d.moved = true;
      d.el.classList.add('dragging');
    }
    const r = this.el.getBoundingClientRect();
    const size = r.width / 8;
    const x = Math.max(-size / 2, Math.min(r.width - size / 2, e.clientX - r.left - size / 2));
    const y = Math.max(-size / 2, Math.min(r.height - size / 2, e.clientY - r.top - size / 2));
    d.el.style.transform = `translate(${x}px, ${y}px)`;
    const over = this.sqFromEvent(e);
    for (const c of this.cells) c.classList.remove('hover');
    if (this.targets().has(over)) this.cellOf(over).classList.add('hover');
  }

  onPointerUp(e) {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    this.drag = null;
    try { this.el.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    for (const c of this.cells) c.classList.remove('hover');

    if (d.moved) {
      d.el.classList.remove('dragging');
      const sq = this.sqFromEvent(e);
      if (this.targets().has(sq)) this.step(sq, { dragged: true });
      else this.glide(d.el, this.transformFor(this.partial[this.partial.length - 1] ?? d.sq), 160);
      return;
    }
    // A plain click on the already-selected piece deselects it.
    if (d.reselect) {
      this.resetSelection();
      this.marks();
    }
  }

  cancelDrag() {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    try { this.el.releasePointerCapture(d.id); } catch { /* already released */ }
    d.el.classList.remove('dragging');
    d.el.style.transform = this.transformFor(this.partial[this.partial.length - 1] ?? d.sq);
  }

  step(sq, { dragged = false } = {}) {
    this.partial.push(sq);
    const candidates = this.candidates();
    const done = candidates.find((m) => m.path.length === this.partial.length);
    if (done) {
      const startHop = this.partial.length - 2; // hops already shown on the board
      this.partial = [];
      this.enabled = false;
      this.marks();
      this.hooks.onMove(done, { startHop });
      return;
    }
    // Intermediate landing of a multi-jump: show the piece there and ghost the victim.
    const hop = this.partial.length - 2;
    const el = this.pieces.get(this.partial[0]);
    this.pieces.get(candidates[0].captures[hop])?.classList.add('ghost');
    if (el) {
      if (dragged) this.glide(el, this.transformFor(sq), 120);
      else this.hop(el, sq, true);
    }
    this.hooks.onStep?.({ capture: true });
    this.marks();
  }

  // ---- animation ----

  glide(el, to, duration) {
    const from = el.style.transform;
    el.style.transform = to;
    if (reducedMotion() || from === to) return Promise.resolve();
    return el.animate([{ transform: from }, { transform: to }], { duration, easing: 'cubic-bezier(.3,.8,.3,1)' })
      .finished.catch(() => {});
  }

  hop(el, to, jump) {
    const duration = jump ? 300 : 240;
    if (jump && !reducedMotion()) {
      el.querySelector('.disc').animate(
        [{ transform: 'scale(1)' }, { transform: 'scale(1.22) translateY(-7%)', offset: 0.45 }, { transform: 'scale(1)' }],
        { duration, easing: 'ease-out' },
      );
    }
    return this.glide(el, this.transformFor(to), duration);
  }

  emIn(sq) {
    const [dr, dc] = this.display(sq);
    return [dc + 0.5, dr + 0.5];
  }

  capture(sq) {
    const el = this.pieces.get(sq);
    if (!el) return;
    this.pieces.delete(sq);
    const color = el.classList.contains(DARK) ? DARK : LIGHT;
    burst(this.fx, ...this.emIn(sq), BURST_COLORS[color]);
    if (reducedMotion()) {
      el.remove();
      return;
    }
    el.classList.remove('ghost');
    el.querySelector('.disc').animate(
      [
        { transform: 'scale(1)', opacity: 1 },
        { transform: 'scale(1.25)', opacity: 0.9, offset: 0.3 },
        { transform: 'scale(0)', opacity: 0 },
      ],
      { duration: 340, easing: 'ease-in', fill: 'forwards' },
    ).finished.then(() => el.remove(), () => el.remove());
  }

  async crown(el, sq) {
    el.classList.add('king');
    this.hooks.onCrown?.();
    burst(this.fx, ...this.emIn(sq), GOLD, { count: 18, spread: 1.1, size: 0.1 });
    if (reducedMotion()) return;
    await el.querySelector('.crown').animate(
      [
        { transform: 'translateY(-160%) scale(1.8)', opacity: 0 },
        { transform: 'translateY(6%) scale(.95)', opacity: 1, offset: 0.7 },
        { transform: 'none', opacity: 1 },
      ],
      { duration: 480, easing: 'cubic-bezier(.3,.9,.4,1.2)' },
    ).finished.catch(() => {});
  }

  // Animates `move` from the current visual position. Returns false if the
  // board doesn't match the move (caller should re-render).
  async animateMove(move, { startHop = 0 } = {}) {
    this.cancelDrag();
    const from = move.path[0];
    const to = move.path[move.path.length - 1];
    const el = this.pieces.get(from);
    if (!el) return false;
    this.animating = true;
    el.classList.remove('selected', 'movable', 'must', 'dragging');
    el.classList.add('moving');
    try {
      for (let i = 0; i < startHop; i++) this.capture(move.captures[i]);
      const jump = move.captures.length > 0;
      for (let i = startHop; i < move.path.length - 1; i++) {
        await this.hop(el, move.path[i + 1], jump);
        if (jump) this.capture(move.captures[i]);
        this.hooks.onStep?.({ capture: jump });
      }
      this.pieces.delete(from);
      this.pieces.set(to, el);
      if (move.crowns) await this.crown(el, to);
    } finally {
      el.classList.remove('moving');
      this.animating = false;
    }
    return true;
  }
}
