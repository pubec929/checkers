// Board styles. The colors live in css/style.css under [data-board="<id>"];
// this module picks one, remembers it, and names the two sides to match.

import { DARK } from './rules.js';

const KEY = 'ckrs-board';
const DEFAULT = 'walnut';

export const THEMES = [
  { id: 'classic', label: 'Classic', names: { dark: 'Black', light: 'Red' } },
  { id: 'walnut', label: 'Walnut', names: { dark: 'Black', light: 'White' } },
  { id: 'marble', label: 'Marble', names: { dark: 'Black', light: 'White' } },
  { id: 'ocean', label: 'Ocean', names: { dark: 'Coral', light: 'White' } },
  { id: 'neon', label: 'Neon', names: { dark: 'Cyan', light: 'Pink' } },
];

const byId = (id) => THEMES.find((t) => t.id === id);

let current = (() => {
  try { return byId(localStorage.getItem(KEY)) || byId(DEFAULT); } catch { return byId(DEFAULT); }
})();
document.documentElement.dataset.board = current.id;

export const colorName = (color) => current.names[color];

export function setTheme(id) {
  const theme = byId(id);
  if (!theme) return;
  current = theme;
  document.documentElement.dataset.board = id;
  try { localStorage.setItem(KEY, id); } catch { /* storage unavailable */ }
  for (const el of document.querySelectorAll('.swatch')) el.setAttribute('aria-pressed', String(el.dataset.board === id));
}

// Particle colors for a captured piece, read from the active style.
export function pieceColors(color) {
  const cs = getComputedStyle(document.documentElement);
  const prefix = color === DARK ? '--pd-' : '--pl-';
  return ['hl', 'base', 'deep', 'hl'].map((k) => cs.getPropertyValue(prefix + k).trim());
}

// Fills `container` with one preview button per style.
export function renderSwatches(container, onPick) {
  container.replaceChildren(
    ...THEMES.map((t) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch';
      b.dataset.board = t.id;
      b.setAttribute('aria-pressed', String(t.id === current.id));
      b.setAttribute('aria-label', `${t.label} board`);
      b.innerHTML = `<span class="tile" aria-hidden="true"></span>${t.label}`;
      b.addEventListener('click', () => onPick(t.id));
      return b;
    }),
  );
}
