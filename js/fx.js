// Visual effects: particle bursts on the board and full-screen confetti.

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// Particles flying out from (x, y), given in the layer's em units.
export function burst(layer, x, y, colors, { count = 14, spread = 0.9, size = 0.12 } = {}) {
  if (reducedMotion()) return;
  for (let i = 0; i < count; i++) {
    const p = document.createElement('div');
    p.className = 'particle';
    const s = size * (0.6 + Math.random() * 0.8);
    p.style.cssText = `left:${x - s / 2}em;top:${y - s / 2}em;width:${s}em;height:${s}em;background:${colors[i % colors.length]}`;
    layer.append(p);
    const angle = (Math.PI * 2 * i) / count + Math.random() * 0.5;
    const dist = spread * (0.5 + Math.random() * 0.6);
    const dx = Math.cos(angle) * dist;
    const dy = Math.sin(angle) * dist;
    p.animate(
      [
        { transform: 'translate(0, 0) scale(1)', opacity: 1 },
        { transform: `translate(${dx}em, ${dy}em) scale(0.2)`, opacity: 0 },
      ],
      { duration: 500 + Math.random() * 300, easing: 'cubic-bezier(.2,.8,.3,1)' },
    ).finished.then(() => p.remove(), () => p.remove());
  }
}

const CONFETTI_COLORS = ['#e4572e', '#f3a712', '#ffd166', '#7bc96f', '#4ea8de', '#f4f1de', '#c7362b', '#2b2d42'];
let confettiRun = 0;

export function confetti(canvas, { duration = 3200, count = 180 } = {}) {
  if (reducedMotion()) return;
  const run = ++confettiRun;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const ctx = canvas.getContext('2d');
  const resize = () => {
    canvas.width = innerWidth * dpr;
    canvas.height = innerHeight * dpr;
  };
  resize();
  addEventListener('resize', resize);
  canvas.classList.add('on');

  const W = () => canvas.width / dpr;
  const parts = Array.from({ length: count }, () => ({
    x: Math.random() * W(),
    y: -20 - Math.random() * innerHeight * 0.6,
    vx: (Math.random() - 0.5) * 3,
    vy: 2 + Math.random() * 3,
    w: 6 + Math.random() * 6,
    h: 8 + Math.random() * 8,
    rot: Math.random() * Math.PI,
    vr: (Math.random() - 0.5) * 0.3,
    wobble: Math.random() * Math.PI * 2,
    color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
    round: Math.random() < 0.3,
  }));

  const start = performance.now();
  const frame = (now) => {
    if (run !== confettiRun) {
      removeEventListener('resize', resize);
      return;
    }
    const t = now - start;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W(), canvas.height / dpr);
    ctx.globalAlpha = t > duration - 600 ? Math.max(0, (duration - t) / 600) : 1;
    for (const p of parts) {
      p.wobble += 0.08;
      p.vy += 0.05;
      p.vx *= 0.99;
      p.x += p.vx + Math.sin(p.wobble) * 0.6;
      p.y += p.vy;
      p.rot += p.vr;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.round) {
        ctx.beginPath();
        ctx.arc(0, 0, p.w / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.scale(1, Math.cos(p.wobble));
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      }
      ctx.restore();
    }
    if (t < duration) requestAnimationFrame(frame);
    else stop();
  };
  const stop = () => {
    removeEventListener('resize', resize);
    if (run !== confettiRun) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    canvas.classList.remove('on');
  };
  requestAnimationFrame(frame);
}

export function stopConfetti(canvas) {
  confettiRun++;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  canvas.classList.remove('on');
}
