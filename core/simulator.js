// A pretend HERO 68 MINI that speaks the same packets as the real one, for the demo and the tests.
// It also refuses what the real keyboard is known to choke on, so a mistake shows up here first.
import { POSITIONS, BY_POS } from './layout.js';
import { DEFAULT_KEYMAP, usageFor } from './keycodes.js';
import { FRAME, ADV, checksum, u16, u32, switchTravel, MAX_TRAVEL_KEYS } from './protocol.js';
import { KeyState } from './keylogic.js';

const r16 = (d, i) => (d[i] << 8) | d[i + 1];
const r32 = (d, i) => ((d[i] << 24) | (d[i + 1] << 16) | (d[i + 2] << 8) | d[i + 3]) >>> 0;
const each = f => new Map(POSITIONS.map(p => [p, f(p)]));

const freshSlot = () => ({
  types: each(() => 28), actuation: each(() => 150), rapid: each(() => [0, 40, 40]), dead: each(() => [10, 5, 0]),
  keymap: DEFAULT_KEYMAP.map(m => new Map(Object.entries(m).map(([k, v]) => [+k, v]))),
  advanced: new Map(), light: [3, 7, 255, 255, 255, 20, 2], side: [2, 7, 255, 255, 255, 4, 2], colors: each(() => [255, 255, 255]),
});

export class SimulatedKeyboard {
  constructor({ model = '11000000000f', firmware = 0x0320, latency = 0, rapidOrder = 'press', deeperMode = false, rawBits = true } = {}) {
    Object.assign(this, { model, firmware, latency, rapidOrder, deeperMode, rawBits });
    this.slots = [freshSlot(), freshSlot(), freshSlot()];
    this.active = 0;
    this.settings = { 0x11: 0, 0x13: 10, 0x15: 0, 0x17: 4, 0x18: 0, 0x19: 1 };
    this.depth = each(() => 0);
    this.states = each(() => new KeyState());
    this.held = new Set(); // usages the PC currently sees as pressed
    this.live = null;
    this.macros = null;
    this.log = [];
    this.writes = 0;
    this.listeners = [];
    this.keyListeners = new Set();
    this.lit = [];
  }
  get slot() { return this.slots[this.active]; }

  // --- pipe used by Link ---
  onReport(f) { this.listeners.push(f); }
  onClose(f) { this.closeListener = f; }
  close() { this.closed = true; }
  unplug() { this.closed = true; this.closeListener?.(); }
  async send(p) {
    if (this.closed) throw new Error('The keyboard was disconnected');
    if (this.latency) await new Promise(r => setTimeout(r, this.latency));
    const r = this.handle(p);
    if (r) queueMicrotask(() => this.listeners.forEach(f => f(r)));
  }

  handle(p) {
    if (p.length !== FRAME || p[62] !== checksum(p)) return null;
    this.log.push(p[0]);
    if (this.log.length > 4000) this.log.splice(0, 2000);
    const [cmd, sub, type, total, index, len] = p;
    const d = p.slice(6, 62);
    const reply = (data, n = data.length) => {
      const r = new Uint8Array(FRAME);
      r.set([cmd, sub, type, total, index, n]);
      r.set(data.slice(0, 56), 6);
      r[62] = checksum(r);
      return r;
    };
    const s = this.slot;
    const ps = n => Array.from({ length: Math.min(n, len >> 1) }, (_, i) => r16(d, i * 2)).filter(k => BY_POS.has(k));
    const table = (map, n, enc) => reply(ps(n).flatMap(k => [...u16(k), ...enc(map.get(k))]));
    const store = (size, n, f) => { for (let i = 0; i + size <= Math.min(len, size * n); i += size) { const k = r16(d, i); if (BY_POS.has(k)) f(k, d.slice(i, i + size)); } this.writes++; return reply([...d]); };
    switch (cmd) {
      case 0x82: return reply({
        1: this.model.match(/../g).map(h => parseInt(h, 16)), 2: [this.firmware & 255, this.firmware >> 8],
        3: [255, 255, 255, 255, 255, 255, 255, 255], 4: [0, 0x3f], 6: [10], 8: [10], 9: [0],
      }[sub] ?? [0], 0);
      case 0x84: return sub === 1 ? reply(s.light) : sub === 6 ? reply(s.side) : reply([this.settings[sub] ?? 0]);
      case 0x04:
        this.writes++;
        if (sub === 1) s.light = [...d.slice(0, 7)];
        else if (sub === 6) s.side = [...d.slice(0, 7)];
        else this.settings[sub] = d[0];
        this.live = null;
        return sub === 0x17 ? null : reply([...d], len);
      case 0x90: return reply([this.active]);
      case 0x10: if (d[0] < 3) this.active = d[0]; this.resetKeys(); return reply([d[0]]);
      case 0x9a: return reply([0]);
      case 0x95: return table(s.types, 18, v => [v]);
      case 0x15: return store(3, 18, (k, r) => s.types.set(k, r[2]));
      case 0x93: return table(s.actuation, 11, v => [...u16(v), 1]);
      case 0x13: return store(5, 11, (k, r) => s.actuation.set(k, r16(r, 2)));
      case 0x99: return table(s.rapid, 6, v => [v[0], ...u16(v[1]), ...u16(v[2]), 1]);
      case 0x19: return store(8, 6, (k, r) => s.rapid.set(k, [r[2], r16(r, 3), r16(r, 5)]));
      case 0x96: return table(s.dead, 6, v => [...u16(v[0]), ...u16(v[1]), 1, v[2]]);
      case 0x16: return store(8, 6, (k, r) => s.dead.set(k, [r16(r, 2), r16(r, 4), r[7]]));
      case 0x83: return table(s.keymap[sub] ?? s.keymap[0], 9, u32);
      case 0x03: return store(6, 9, (k, r) => s.keymap[sub].set(k, r32(r, 2)));
      case 0x86: return table(s.colors, 11, v => v);
      case 0x06: return store(5, 11, (k, r) => s.colors.set(k, [...r.slice(2, 5)]));
      case 0x92: {
        if (!len) return reply([...s.advanced.keys()].flatMap(u16));
        const a = s.advanced.get(r16(d, 0));
        const r = reply(a ? a.data : [...u16(r16(d, 0)), 0], a ? a.len : 3);
        r[2] = a?.type ?? 0;
        r[62] = checksum(r);
        return r;
      }
      case 0x12: {
        this.writes++;
        const keys = type === ADV.SOCD ? [r16(d, 1), r16(d, 3)] : [r16(d, 0)];
        for (const k of keys) { if (type) s.advanced.set(k, { type, len, data: [...d], keys }); else s.advanced.delete(k); }
        return reply([...d], len);
      }
      case 0x05: {
        this.writes++;
        if (index === 0) this.macros = [];
        this.macros.push(...d.slice(0, len));
        return reply([], 0);
      }
      case 0x08: {
        if (sub === 2) { this.live = null; return null; }
        if (index === 0) this.stream = [];
        this.stream?.push(...d.slice(0, len));
        if (index === total - 1 && this.stream) {
          if (this.stream.length > 255) throw new Error('Simulator: live colour frame is longer than the keyboard accepts');
          const out = {};
          for (let i = 0; i < this.stream.length;) { const [r, g, b, n] = this.stream.slice(i, i + 4); for (const k of this.stream.slice(i + 4, i + 4 + n)) out[k] = [r, g, b]; i += 4 + n; }
          this.live = out;
          this.liveCount = (this.liveCount ?? 0) + 1;
        }
        return null;
      }
      case 0x98: {
        if (sub !== 1) return reply([], 0);
        if (len > MAX_TRAVEL_KEYS * 2) { this.crashed = true; this.unplug(); return null; }
        return reply(ps(MAX_TRAVEL_KEYS).flatMap(k => [...u16(k), ...u16(this.depth.get(k)), (this.rawBits ? this.states.get(k).down : this.sending?.has(k)) ? 0x80 : 0, 0]));
      }
      case 0x94: return reply(sub === 5 ? ps(9).flatMap(k => [...u16(k), ...u16(500), ...u16(2400)]) : []);
      default: return null;
    }
  }

  // --- pretend fingers ---
  travelOf(p) { return switchTravel(this.slot.types.get(p)); }
  resetKeys() { for (const s of this.states.values()) Object.assign(s, { down: false, live: false, turn: 0 }); }
  /** Move a key to `mm` and run the keyboard's own press logic, including SOCD. */
  press(p, mm) {
    const s = this.slot;
    const travel = this.travelOf(p);
    mm = Math.min(travel, Math.max(0, mm));
    this.depth.set(p, Math.round(mm * 100));
    const st = this.states.get(p);
    const was = st.down;
    const [on, a, b] = s.rapid.get(p);
    const [press, release] = this.rapidOrder === 'press' ? [a, b] : [b, a];
    const [top, bottom, dz] = s.dead.get(p);
    st.update(mm, { actuation: s.actuation.get(p) / 100, rapid: { on: !!on, press: press / 100, release: release / 100 }, deadzone: { on: !!dz, top: top / 100, bottom: bottom / 100 } }, travel);
    if (st.down && !was) this.order = [...(this.order ?? []).filter(k => k !== p), p];
    this.output();
  }
  output() {
    const s = this.slot;
    const down = new Set(POSITIONS.filter(p => this.states.get(p).down));
    for (const a of new Set(s.advanced.values())) {
      if (a.type !== ADV.SOCD || !a.keys.every(k => down.has(k))) continue;
      const [x, y] = a.keys;
      const mode = a.data[5];
      const later = this.order.indexOf(x) > this.order.indexOf(y) ? x : y;
      const deeper = this.depth.get(x) >= this.depth.get(y) ? x : y;
      const win = { 0: null, 1: later, 2: this.deeperMode ? deeper : later, 3: x, 4: y }[mode];
      for (const k of a.keys) if (k !== win) down.delete(k);
    }
    this.sending = down;
    const next = new Set([...down].map(p => s.keymap[0].get(p)).filter(Boolean));
    for (const u of this.held) if (!next.has(u)) this.keyListeners.forEach(f => f(u, false));
    for (const u of next) if (!this.held.has(u)) this.keyListeners.forEach(f => f(u, true));
    this.held = next;
  }
  /** Colours a person would see right now, for the demo and for tests. */
  shown() {
    if (this.live) return this.live;
    if (this.slot.light[0] !== 19) return null;
    const k = this.slot.light[5] / 20;
    return Object.fromEntries([...this.slot.colors].map(([p, c]) => [p, c.map(v => Math.round(v * k))]));
  }
}
export const usageOf = p => usageFor(BY_POS.get(p).code);
