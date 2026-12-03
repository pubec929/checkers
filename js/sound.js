// Synthesized sound effects (Web Audio, no audio files).

const MUTE_KEY = 'ckrs-muted';

let ctx = null;
let master = null;
let noiseBuffer = null;
let muted = (() => {
  try { return localStorage.getItem(MUTE_KEY) === '1'; } catch { return false; }
})();

function audio() {
  if (muted) return null;
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    const comp = ctx.createDynamicsCompressor();
    master = ctx.createGain();
    master.gain.value = 0.6;
    master.connect(comp);
    comp.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

// Browsers only allow audio after a user gesture; call this from one.
export function unlockAudio() {
  audio();
}

export const isMuted = () => muted;

export function setMuted(value) {
  muted = value;
  try { localStorage.setItem(MUTE_KEY, value ? '1' : '0'); } catch { /* storage unavailable */ }
}

function tone(c, { f, f2, type = 'sine', t = 0, dur = 0.15, gain = 0.25, attack = 0.004 }) {
  const t0 = c.currentTime + t;
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(f, t0);
  if (f2) osc.frequency.exponentialRampToValueAtTime(f2, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(master);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

function noise(c, { t = 0, dur = 0.06, gain = 0.3, freq = 1800, q = 1.2 }) {
  if (!noiseBuffer) {
    noiseBuffer = c.createBuffer(1, Math.floor(c.sampleRate * 0.5), c.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  const t0 = c.currentTime + t;
  const src = c.createBufferSource();
  const filter = c.createBiquadFilter();
  const g = c.createGain();
  src.buffer = noiseBuffer;
  filter.type = 'bandpass';
  filter.frequency.value = freq;
  filter.Q.value = q;
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(filter).connect(g).connect(master);
  src.start(t0);
  src.stop(t0 + dur + 0.02);
}

function play(fn) {
  const c = audio();
  if (!c) return;
  try { fn(c); } catch (e) { console.warn('sound failed', e); }
}

export const sfx = {
  select: () => play((c) => tone(c, { f: 1400, type: 'triangle', dur: 0.05, gain: 0.05 })),
  move: () => play((c) => {
    noise(c, { freq: 900, q: 2, dur: 0.07, gain: 0.35 });
    tone(c, { f: 190, f2: 120, dur: 0.12, gain: 0.3 });
  }),
  capture: () => play((c) => {
    noise(c, { freq: 2600, q: 1, dur: 0.09, gain: 0.4 });
    tone(c, { f: 520, f2: 260, type: 'triangle', dur: 0.14, gain: 0.16 });
    tone(c, { f: 150, f2: 90, dur: 0.16, gain: 0.3 });
  }),
  king: () => play((c) => {
    [784, 988, 1175, 1568].forEach((f, i) => tone(c, { f, type: 'triangle', t: i * 0.07, dur: 0.35, gain: 0.12 }));
  }),
  win: () => play((c) => {
    [523, 659, 784, 1047].forEach((f, i) => tone(c, { f, type: 'triangle', t: i * 0.11, dur: 0.4, gain: 0.15 }));
    tone(c, { f: 1047, t: 0.44, dur: 0.9, gain: 0.1 });
    tone(c, { f: 1319, t: 0.44, dur: 0.9, gain: 0.07 });
  }),
  lose: () => play((c) => {
    [392, 349, 311, 262].forEach((f, i) => tone(c, { f, t: i * 0.16, dur: 0.42, gain: 0.13 }));
  }),
  draw: () => play((c) => {
    tone(c, { f: 523, type: 'triangle', dur: 0.3, gain: 0.12 });
    tone(c, { f: 659, type: 'triangle', t: 0.15, dur: 0.45, gain: 0.12 });
  }),
  notify: () => play((c) => {
    tone(c, { f: 880, dur: 0.18, gain: 0.1 });
    tone(c, { f: 1320, t: 0.1, dur: 0.28, gain: 0.1 });
  }),
  invalid: () => play((c) => tone(c, { f: 160, f2: 120, type: 'square', dur: 0.12, gain: 0.04 })),
};
