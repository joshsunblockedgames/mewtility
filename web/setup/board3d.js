// The keyboard in the setup window: 68 keys in a little 3D drawing on a canvas, lit by the driver's
// own effect engine (core/effects.js). It builds itself, fills up as a progress bar and draws a tick.
import { BY_CODE, KEYS } from '../../core/layout.js';
import { LightEngine, baseEffect } from '../../core/effects.js';
import { presetColors } from '../../core/profile.js';

const still = matchMedia('(prefers-reduced-motion: reduce)');
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = v => { v = clamp(v); return v * v * (3 - 2 * v); };
/** Shoots past the end a little and settles, like a keycap snapping onto its switch. */
const snap = v => { v = clamp(v) - 1; return 1 + 2.2 * v * v * v + 1.2 * v * v; };
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const css = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
const ACCENT = [169, 143, 240], RED = [255, 90, 80], CAP = [44, 47, 50], SIDE = [24, 26, 28];

// Where the camera stands: turn, tilt, place in the window (parts of its width and height), pixels per key.
const POSES = {
  side: { yaw: -0.86, tilt: 0.82, x: 0.845, y: 0.53, unit: 37 },
  front: { yaw: 0, tilt: 0.8, x: 0.5, y: 0.36, unit: 46 },
  top: { yaw: 0, tilt: 1.12, x: 0.5, y: 0.36, unit: 46 },
};
const TICK = ['KeyS', 'KeyD', 'KeyC', 'KeyV', 'KeyH', 'KeyJ', 'KeyI', 'KeyO', 'Digit0', 'Minus'];
const WORD = ['KeyH', 'KeyE', 'KeyR', 'KeyO', 'Digit6', 'Digit8'];

export class Board3D {
  constructor(canvas) {
    this.c = canvas;
    this.g = canvas.getContext('2d');
    this.engine = new LightEngine(null);
    this.cam = { ...POSES.side };
    this.goal = POSES.side;
    this.mode = 'effects';
    this.since = this.born = performance.now() / 1000;
    this.fill = this.wanted = 0;
    this.look = [0, 0];
    this.keys = KEYS.map(k => ({ ...k, code: k.code, light: [0, 0, 0], drop: 0, speed: 0, order: (k.cx + k.cy * 0.7) / 19, wait: k.x * 0.035 + k.y * 0.05 + Math.random() * 0.16, leave: Math.random() * 0.8 }));
    this.byCode = new Map(this.keys.map(k => [k.code, k]));
    this.effects(true);
    addEventListener('resize', () => this.size());
    addEventListener('pointermove', e => { this.look = [e.clientX / innerWidth - 0.5, e.clientY / innerHeight - 0.5]; });
    addEventListener('keydown', e => { if (!e.repeat) this.press(e.code, true); });
    addEventListener('keyup', e => this.press(e.code, false));
    addEventListener('blur', () => this.keys.forEach(k => k.held && this.press(k.code, false)));
    this.size();
    const loop = () => { this.draw(performance.now() / 1000); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }
  size() { const d = devicePixelRatio || 1; [this.w, this.h, this.d] = [innerWidth, innerHeight, d]; this.c.width = this.w * d; this.c.height = this.h * d; }
  /** Moving light for the app, colours that stand still for the web driver. */
  effects(on) {
    this.engine.set({ brightness: 1, colors: presetColors('Sunset'), base: on && !still.matches ? baseEffect('Spiral', { spin: 26, twist: 48, primary: '#ffc62e', secondary: '#ff2f57' }) : baseEffect('Static'), fx: on ? [baseEffect('Ripple', { speed: 14, fade: 60, floor: 175 })] : [] });
  }
  show(mode, pose) { if (mode !== this.mode) { this.mode = mode; this.since = performance.now() / 1000; } if (pose) this.goal = POSES[pose]; if (still.matches) this.cam = { ...this.goal }; }
  press(code, down) {
    const k = this.byCode.get(code);
    if (!k) return;
    k.held = down;
    this.engine.key(k.pos, down, performance.now() / 1000);
  }
  /** Types the keyboard's name now and then, so the lights have something to react to. */
  type(t) {
    const at = (t - this.born - 2.1) % 9;
    const n = this.mode === 'effects' && !still.matches && at >= 0 ? Math.floor(at / 0.26) : -1;
    if (n === this.typed) return;
    if (this.auto) this.press(this.auto, false);
    this.typed = n;
    this.auto = WORD[n];
    if (this.auto) this.press(this.auto, true);
  }
  lightOf(k, t, frame) {
    const age = t - this.since;
    switch (this.mode) {
      case 'progress': return this.fill >= k.order ? ACCENT : [26, 28, 30];
      case 'leave': return [60, 62, 66];
      case 'failed': return RED.map(v => v * 0.55);
      case 'tick': {
        const i = TICK.indexOf(k.code), ring = Math.abs(Math.hypot(k.cx - 8, (k.cy - 2.5) * 1.3) - age * 15);
        const lit = i >= 0 ? ease((age - 0.45 - i * 0.05) / 0.2) : 0;
        const wave = still.matches ? 0 : clamp(1 - ring / 1.8) * clamp(1.2 - age);
        return mix(mix(ACCENT.map(v => v * 0.09), ACCENT, lit), [238, 230, 255], wave);
      }
      default: return frame[k.pos];
    }
  }
  /** Lifts a key off the board, in key heights: arriving, pressed, popping or leaving. */
  move(k, t, dt) {
    const age = t - this.born, now = t - this.since;
    k.alpha = 1;
    let z = 0;
    if (!still.matches && age < 2) { const p = (age - 0.25 - k.wait) / 0.55; z += (1 - snap(p)) * 5; k.alpha = clamp(p * 3); }
    let rest = k.held ? -0.26 : 0;
    if (this.mode === 'tick' && TICK.includes(k.code) && now > 0.45 + TICK.indexOf(k.code) * 0.05) rest += 0.28;
    if (this.mode === 'progress' && this.fill >= k.order && !k.lit) { k.lit = true; k.speed -= still.matches ? 0 : 5; }
    if (this.mode !== 'progress') k.lit = false;
    k.speed += ((rest - k.drop) * 420 - k.speed * 26) * dt;
    k.drop += k.speed * dt;
    if (this.mode === 'leave') { const p = clamp((this.fill - k.leave) / 0.2); z += p * p * 6; k.alpha = 1 - p; }
    return z + k.drop;
  }
  draw(t) {
    const g = this.g, dt = Math.min(0.03, t - (this.last ?? t));
    this.last = t;
    this.type(t);
    const near = 1 - Math.exp(-dt * 5);
    for (const n in this.cam) this.cam[n] += (this.goal[n] - this.cam[n]) * near;
    this.fill += (this.wanted - this.fill) * (1 - Math.exp(-dt * 7));
    if (this.wanted - this.fill < 0.004) this.fill = this.wanted;
    const sway = still.matches ? [0, 0] : this.sway = mix(this.sway ?? [0, 0], this.look, 1 - Math.exp(-dt * 4));
    const yaw = this.cam.yaw + sway[0] * 0.12, tilt = this.cam.tilt - sway[1] * 0.1;
    const [cy, sy, ct, st] = [Math.cos(yaw), Math.sin(yaw), Math.cos(tilt), Math.sin(tilt)];
    const [ox, oy, u] = [this.cam.x * this.w, this.cam.y * this.h, this.cam.unit];
    const depth = (x, y, z) => ((x - 8) * sy + (y - 2.5) * cy) * ct + z * st;
    const P = (x, y, z) => { const [X, Y] = [(x - 8) * cy - (y - 2.5) * sy, (x - 8) * sy + (y - 2.5) * cy]; const s = 30 / (30 - Y * ct - z * st) * u; return [ox + X * s, oy + (Y * st - z * ct) * s]; };
    const poly = (p, r = 0) => {
      g.beginPath();
      p.forEach((a, i) => {
        const b = p[(i + 1) % p.length], c = p[(i + 2) % p.length];
        if (!r) return i ? g.lineTo(...a) : g.moveTo(...a);
        const cut = (m, n) => { const l = Math.hypot(n[0] - m[0], n[1] - m[1]) || 1, q = Math.min(0.45, r / l); return [m[0] + (n[0] - m[0]) * q, m[1] + (n[1] - m[1]) * q]; };
        const [from, on] = [cut(b, a), cut(b, c)];
        if (!i) g.moveTo(...cut(a, b));
        g.lineTo(...from); g.quadraticCurveTo(...b, ...on);
      });
      g.closePath();
    };
    /** Draws in key units on a level plane around a point. */
    const flat = (x, y, z, scale) => { const [o, a, b] = [P(x, y, z), P(x + 1, y, z), P(x, y + 1, z)]; const d = this.d * scale; g.setTransform((a[0] - o[0]) * d, (a[1] - o[1]) * d, (b[0] - o[0]) * d, (b[1] - o[1]) * d, o[0] * this.d, o[1] * this.d); };
    const upright = () => g.setTransform(this.d, 0, 0, this.d, 0, 0);
    const glow = (c, a, r) => { const f = g.createRadialGradient(0, 0, 0, 0, 0, r); f.addColorStop(0, css(c, a)); f.addColorStop(0.5, css(c, a * 0.35)); f.addColorStop(1, css(c, 0)); g.fillStyle = f; g.fillRect(-r, -r, r * 2, r * 2); };

    const age = t - this.born;
    const frame = this.engine.frame(t);
    const on = k => (still.matches ? 1 : ease((age - 1.05 - k.x * 0.045) / 0.5));
    for (const k of this.keys) {
      k.z = this.move(k, t, dt);
      k.light = mix(k.light, this.lightOf(k, t, frame).map(v => v * on(k)), 1 - Math.exp(-dt * 16));
    }
    upright();
    g.clearRect(0, 0, this.w, this.h);
    const body = this.mode === 'leave' ? 1 - 0.65 * ease((this.fill - 0.8) / 0.2) : still.matches ? 1 : ease(age / 0.4);
    g.globalAlpha = body;

    // light that spills onto the desk
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 8; i++) {
      const part = this.keys.filter(k => k.cx >= i * 2 && k.cx < i * 2 + 2);
      const c = part.reduce((s, k) => s.map((v, n) => v + k.light[n] * k.alpha / part.length), [0, 0, 0]);
      flat(i * 2 + 1, 2.6, -1, 1); glow(c, 0.13, 5.5);
    }
    upright();
    g.globalCompositeOperation = 'source-over';

    // case
    const box = (x0, y0, x1, y1, z) => [P(x0, y0, z), P(x1, y0, z), P(x1, y1, z), P(x0, y1, z)];
    const top = box(-0.4, -0.75, 16.4, 5.4, 0.12), low = box(-0.4, -0.75, 16.4, 5.4, -0.75);
    poly(low, u * 0.4); g.fillStyle = '#0b0c0d'; g.fill();
    for (const [a, b] of [[3, 2], [2, 1], [0, 3]]) if ((top[b][0] - top[a][0]) * (low[a][1] - top[a][1]) - (top[b][1] - top[a][1]) * (low[a][0] - top[a][0]) > 0) { poly([top[a], top[b], low[b], low[a]]); g.fillStyle = a === 3 ? '#1b1d1f' : '#141617'; g.fill(); }
    poly(top, u * 0.35); g.fillStyle = '#1e2022'; g.fill(); g.strokeStyle = '#3a3e42'; g.lineWidth = 1; g.stroke();
    poly(box(-0.08, -0.08, 16.08, 5.08, 0), u * 0.12); g.fillStyle = '#0c0d0e'; g.fill();

    // light under the keys
    g.save();
    poly(box(-0.08, -0.08, 16.08, 5.08, 0), u * 0.12); g.clip();
    g.globalCompositeOperation = 'lighter';
    for (const k of this.keys) for (let i = 0, n = Math.max(1, Math.round(k.w / 1.5)); i < n; i++) { flat(k.x + (i + 0.5) * k.w / n, k.cy, 0, 1); glow(k.light, 0.85, 0.95); }
    g.restore();
    upright();

    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const k of [...this.keys].sort((a, b) => depth(a.cx, a.cy, 0) - depth(b.cx, b.cy, 0))) {
      if (k.alpha <= 0.01) continue;
      g.globalAlpha = k.alpha * body;
      const [x0, y0, x1, y1, z] = [k.x + 0.05, k.y + 0.05, k.x + k.w - 0.05, k.y + 0.95, k.z + 0.08];
      const b = box(x0, y0, x1, y1, z), c = box(x0 + 0.1, y0 + 0.06, x1 - 0.1, y1 - 0.14, z + 0.5);
      for (const [i, j, shade] of [[0, 3, 0.8], [2, 1, 0.8], [3, 2, 1]]) if ((c[j][0] - c[i][0]) * (b[i][1] - c[i][1]) - (c[j][1] - c[i][1]) * (b[i][0] - c[i][0]) > 0) {
        poly([c[i], c[j], b[j], b[i]]);
        const f = g.createLinearGradient(c[i][0], c[i][1], b[i][0], b[i][1]);
        f.addColorStop(0, css(mix(SIDE, k.light, 0.1).map(v => v * shade))); f.addColorStop(1, css(mix(SIDE, k.light, 0.42).map(v => v * shade)));
        g.fillStyle = f; g.fill();
      }
      poly(c, u * 0.13);
      g.fillStyle = css(mix(CAP, k.light, 0.13)); g.fill();
      g.strokeStyle = css(mix([84, 89, 94], k.light, 0.35), 0.55); g.lineWidth = 0.8; g.stroke();
      flat(k.cx, k.cy - 0.04, z + 0.5, 0.01);
      const long = k.label.length > 3;
      g.font = `700 ${long ? 23 : k.label.length > 1 ? 27 : 34}px "Nunito Sans", system-ui, sans-serif`;
      g.fillStyle = css(mix(k.light, [255, 255, 255], 0.3));
      g.fillText(k.label, 0, 0, Math.max(54, k.w * 100 - 40));
      upright();
    }
    g.globalAlpha = 1;
  }
}
