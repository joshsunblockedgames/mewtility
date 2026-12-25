// The Wootility lighting model: one base layer, then effect layers on top. Names, ranges and
// defaults were read from Wootility v5.4.3. The animation maths is written from scratch.
import { KEYS, BY_POS } from './layout.js';
import { rgb } from './protocol.js';

// [parameter, label, unit, min, max, default, shown value]
const pct255 = v => Math.round(v / 2.55);
const S = {
  brightness: (d = 30) => ({ key: 'floor', label: 'Base Brightness', unit: '%', min: 0, max: 255, def: d, show: pct255 }),
  seconds: (key, label, min, max, def) => ({ key, label, unit: 's', min, max, def, show: v => (v / 4).toFixed(2) }),
  curve: { key: 'curve', label: 'Use Analog Curve', def: false },
};
export const EFFECTS = {
  Static: { base: true, params: [] },
  Wave: { base: true, params: [S.seconds('speed', 'Speed', 4, 60, 16), { key: 'direction', label: 'Direction', options: ['Left', 'Right'], def: 'Right' }] },
  Cycle: { base: true, params: [S.seconds('speed', 'Speed', 4, 80, 48)] },
  Noise: { base: true, params: [{ key: 'speed', label: 'Speed', unit: '%', min: 0, max: 255, def: 50, show: pct255 }, { key: 'scale', label: 'Scale', unit: '%', min: 0, max: 100, def: 25, show: v => v },
    { key: 'primary', label: 'Primary Colour', color: true, def: '#0040ff' }, { key: 'secondary', label: 'Secondary Colour', color: true, def: '#ff0091' }] },
  Spiral: { base: true, params: [{ key: 'spin', label: 'Spin Speed', unit: '%', min: 0, max: 127, def: 50, show: v => Math.round(v / 1.27) }, { key: 'twist', label: 'Spiral Speed', unit: '%', min: 0, max: 127, def: 70, show: v => Math.round(v / 1.27) },
    { key: 'spinCw', label: 'Spin Clockwise', def: false }, { key: 'twistCw', label: 'Spiral Clockwise', def: true },
    { key: 'primary', label: 'Primary Colour', color: true, def: '#0040ff' }, { key: 'secondary', label: 'Secondary Colour', color: true, def: '#ff0091' }] },
  Jelly: { params: [S.brightness(), S.curve], travel: true },
  Scan: { params: [{ key: 'width', label: 'Width', unit: 'Key(s)', min: 1, max: 7, def: 1, show: v => v }, { key: 'speed', label: 'Speed', unit: 'keys/s', min: 1, max: 50, def: 15, show: v => v }, S.brightness(),
    { key: 'direction', label: 'Direction', options: ['Horizontal', 'Vertical'], def: 'Horizontal' }] },
  Breath: { params: [S.seconds('speed', 'Speed', 1, 40, 15), { ...S.brightness(0), label: 'Secondary Brightness' }] },
  Ripple: { params: [{ key: 'speed', label: 'Spread Speed', unit: 'keys/s', min: 1, max: 50, def: 20, show: v => v }, { key: 'fade', label: 'Fade Speed', unit: 's', min: 1, max: 253, def: 30, show: v => (v * 0.015).toFixed(2) }, S.brightness(),
    { key: 'random', label: 'Random Colours', def: false }, { key: 'inverted', label: 'Inverted', def: false }], press: true },
  Touch: { params: [S.brightness(), S.curve], travel: true },
  AOE: { params: [S.brightness(), S.curve], travel: true },
  Mixing: { params: [S.curve], travel: true },
  Trail: { params: [S.seconds('speed', 'Speed', 1, 40, 4), S.brightness(), { key: 'colour', label: 'Colour Mode', options: ['Base Layer', 'Random Colours', 'Single Colour'], def: 'Base Layer' },
    { key: 'primary', label: 'Colour', color: true, def: '#ffffff', when: p => p.colour === 'Single Colour' }, { key: 'direction', label: 'Fade Direction', options: ['Normal', 'Inverted'], def: 'Normal' }], press: true },
  'RT display': { params: [S.brightness(140)], travel: true },
};
export const BASES = Object.keys(EFFECTS).filter(n => EFFECTS[n].base);
export const LAYERS = Object.keys(EFFECTS).filter(n => !EFFECTS[n].base);

export function baseEffect(type, from) {
  from ??= {};
  if (!Object.hasOwn(EFFECTS, type)) type = 'Static';
  const out = { type };
  for (const p of EFFECTS[type].params) {
    const v = from[p.key];
    const ok = p.options ? p.options.includes(v) : p.color ? /^#[0-9a-f]{6}$/i.test(v) : p.max !== undefined ? Number.isFinite(v) : typeof v === 'boolean';
    out[p.key] = ok ? (p.max !== undefined ? Math.min(p.max, Math.max(p.min, v)) : v) : p.def;
  }
  return out;
}
export const wantsTravel = l => l.engine === 'effects' && l.fx.some(f => EFFECTS[f.type].travel || EFFECTS[f.type].press);
export const isAnimated = l => l.engine === 'effects' && (l.base.type !== 'Static' || l.fx.length > 0);

const clamp = v => Math.min(1, Math.max(0, v));
const smooth = v => { v = clamp(v); return v * v * (3 - 2 * v); };
const mix = (a, b, t) => [0, 1, 2].map(i => a[i] + (b[i] - a[i]) * t);
export function hsv(h, s = 1, v = 1) {
  h = ((h % 1) + 1) % 1 * 6;
  const f = n => { const k = (n + h) % 6; return 255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))); };
  return [f(5), f(3), f(1)];
}
const hash = (x, y, z) => { const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return n - Math.floor(n); };
function noise(x, y, z) {
  const [i, j, k] = [x, y, z].map(Math.floor);
  const [u, v, w] = [x - i, y - j, z - k].map(smooth);
  const l = (a, b, t) => a + (b - a) * t;
  const face = dz => l(l(hash(i, j, k + dz), hash(i + 1, j, k + dz), u), l(hash(i, j + 1, k + dz), hash(i + 1, j + 1, k + dz), u), v);
  return l(face(0), face(1), w);
}
const NUMBER_ROW = KEYS.filter(k => /^Digit/.test(k.code));
const RGB_KEYS = ['ArrowLeft', 'ArrowDown', 'ArrowRight'].map(c => KEYS.find(k => k.code === c).pos);

export class LightEngine {
  constructor(lighting) { this.set(lighting); this.presses = []; this.down = new Set(); }
  set(lighting) { this.l = lighting; }
  /** Record a key going down or up. `t` is in seconds. */
  key(pos, down, t) {
    if (down === this.down.has(pos)) return;
    if (down) {
      this.down.add(pos);
      this.presses.push({ pos, t, up: null, hue: Math.random() });
      if (this.presses.length > 48) this.presses.shift();
    } else {
      this.down.delete(pos);
      for (const p of this.presses) if (p.pos === pos) p.up ??= t;
    }
  }
  /**
   * @param t seconds
   * @param travel {position: 0..1} how far each key is pressed
   * @param active Set of positions the keyboard reports as actuated
   */
  frame(t, travel = {}, active = this.down) {
    const { base, fx, colors, brightness } = this.l;
    const depth = f => p => { const v = clamp(travel[p] ?? 0); return f.curve ? v * v : v; };
    const out = {};
    for (const k of KEYS) {
      let c = this.base(base, k, t, colors);
      for (const f of fx) c = this.layer(f, k, c, t, depth(f), active);
      out[k.pos] = c.map(v => Math.round(Math.min(255, Math.max(0, v)) * brightness));
    }
    const oldest = t - 6;
    this.presses = this.presses.filter(p => p.t > oldest || p.up === null);
    return out;
  }
  base(b, k, t, colors) {
    switch (b.type) {
      case 'Wave': return hsv(k.cx / 16 + (b.direction === 'Left' ? 1 : -1) * t / (b.speed / 4));
      case 'Cycle': return hsv(t / (b.speed / 4));
      case 'Noise': {
        const s = 0.08 + b.scale / 100 * 0.9;
        return mix(rgb(b.primary), rgb(b.secondary), smooth((noise(k.cx * s, k.cy * s, t * b.speed / 60) - 0.2) / 0.6));
      }
      case 'Spiral': {
        const [x, y] = [k.cx - 8, (k.cy - 2.5) * 1.6];
        const phase = (b.spinCw ? -1 : 1) * t * b.spin / 127 * 6 + Math.atan2(y, x) * 2 + (b.twistCw ? 1 : -1) * Math.hypot(x, y) * b.twist / 127;
        return mix(rgb(b.primary), rgb(b.secondary), smooth(0.5 + 0.5 * Math.sin(phase)));
      }
      default: return rgb(colors[k.pos]);
    }
  }
  /** Most layers dim the base to its floor and light it back up where the effect is. */
  layer(f, k, c, t, depth, active) {
    const floor = (f.floor ?? 0) / 255;
    const lit = (m, color = c) => mix(c.map(v => v * floor), color, clamp(m));
    switch (f.type) {
      case 'Jelly': {
        let m = 0;
        for (const q of KEYS) { const d = depth(q.pos); if (d > 0.02) m = Math.max(m, clamp(1 + d * 3.5 - Math.hypot(k.cx - q.cx, k.cy - q.cy))); }
        return lit(m);
      }
      case 'AOE': {
        let m = 0;
        for (const q of KEYS) { const d = depth(q.pos); if (d > 0.02) m = Math.max(m, d * smooth(1.35 - Math.hypot(k.cx - q.cx, k.cy - q.cy) / 2.6)); }
        return lit(m);
      }
      case 'Scan': {
        const across = f.direction === 'Horizontal';
        const span = across ? 16 : 5;
        const at = (t * f.speed) % (span * 2);
        const head = at < span ? at : span * 2 - at;
        const gap = Math.max(0, Math.abs((across ? k.cx : k.cy) - head) - (across ? k.w / 2 : 0.5));
        return lit(1 - Math.max(0, gap - (f.width - 1) / 2));
      }
      case 'Breath': return lit(0.5 + 0.5 * Math.cos(t / (f.speed / 4) * Math.PI * 2));
      case 'Ripple': {
        let m = 0, color = c;
        const life = f.fade * 0.015;
        for (const p of this.presses) {
          const q = BY_POS.get(p.pos);
          const age = t - p.t;
          const r = age * f.speed;
          const ring = clamp(1.2 - Math.abs(Math.hypot(k.cx - q.cx, k.cy - q.cy) - r)) * clamp(1 - age / (life + 0.35));
          if (ring > m) { m = ring; if (f.random) color = hsv(p.hue); }
        }
        return f.inverted ? lit(1 - m) : lit(m, color);
      }
      case 'Trail': {
        let m = 0, hue = 0;
        for (const p of this.presses) if (p.pos === k.pos) { const v = p.up === null ? 1 : clamp(1 - (t - p.up) / (f.speed / 4)); if (v >= m) { m = v; hue = p.hue; } }
        const color = f.colour === 'Random Colours' ? hsv(hue) : f.colour === 'Single Colour' ? rgb(f.primary) : c;
        return f.direction === 'Inverted' ? lit(1 - m) : lit(m, color);
      }
      case 'Touch': {
        const i = NUMBER_ROW.indexOf(k);
        if (i < 0) return lit(0);
        const deepest = Math.max(0, ...KEYS.map(q => depth(q.pos)));
        return lit(deepest * 10 - i);
      }
      case 'Mixing': return RGB_KEYS.map(p => depth(p) * 255);
      case 'RT display': {
        const d = depth(k.pos);
        return d < 0.03 ? lit(0) : active.has(k.pos) ? [0, 255, 60] : [255, 30, 30];
      }
      default: return c;
    }
  }
}
