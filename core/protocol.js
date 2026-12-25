// AULA HERO wire protocol. Every packet is 63 bytes on HID report 9:
//   [0] command  [1] sub/slot/layer  [2] type  [3] packet count  [4] packet index
//   [5] data length  [6..61] data  [62] checksum = 255 - ((9 + sum of bytes 0..61) mod 256)
// Reads use the write command with bit 7 set. The keyboard answers by echoing the header.
// See PROTOCOL.md for where each fact comes from and what is still unproven on a MINI.
import { modelName } from './models.js';
import { POSITIONS } from './layout.js';

export const VENDOR_ID = 0x372e;
export const REPORT_ID = 9;
export const FRAME = 63;
export const SLOTS = 3;
/** Asking for more than nine keys' travel in one packet has restarted a real keyboard. */
export const MAX_TRAVEL_KEYS = 9;

export const POLLING = { 1000: 0, 500: 1, 250: 2, 125: 3, 8000: 4, 4000: 5, 2000: 6 };
export const POLLING_HZ = Object.fromEntries(Object.entries(POLLING).map(([hz, v]) => [v, +hz]));
const SWITCH_TRAVEL = { 0: 4, 2: 3.7, 6: 3.7, 7: 3.5, 10: 3.5, 18: 3.5, 25: 2.8, 27: 3.3, 28: 3, 32: 3, 34: 3.5, 40: 3, 60: 3.3, 63: 3.3 };
export const switchTravel = type => SWITCH_TRAVEL[type] ?? 3.4;

export const u16 = v => [(v >> 8) & 255, v & 255];
export const u32 = v => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const rd16 = (d, i) => (d[i] << 8) | d[i + 1];
const rd32 = (d, i) => ((d[i] << 24) | (d[i + 1] << 16) | (d[i + 2] << 8) | d[i + 3]) >>> 0;
export const chunk = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

export function checksum(p) {
  let sum = REPORT_ID;
  for (let i = 0; i < FRAME - 1; i++) sum += p[i];
  return 255 - (sum & 255);
}
export function frame(cmd, sub = 0, data = [], { type = 0, total = 1, index = 0, len = data.length } = {}) {
  if (data.length > 56) throw new RangeError('A packet holds at most 56 data bytes');
  const p = new Uint8Array(FRAME);
  p.set([cmd, sub, type, total, index, len]);
  p.set(data, 6);
  p[62] = checksum(p);
  return p;
}

// Only commands this driver understands may reach the keyboard. Factory reset (0x11),
// firmware updates and anything unknown are refused here, whichever way we are connected.
const READS = new Set([0x82, 0x83, 0x84, 0x86, 0x87, 0x90, 0x92, 0x93, 0x95, 0x96, 0x99, 0x9a]);
const WRITES = new Set([0x03, 0x05, 0x06, 0x10, 0x12, 0x13, 0x15, 0x16, 0x19, 0x1a]);
const SETTINGS = new Set([0x01, 0x06, 0x11, 0x13, 0x15, 0x17, 0x18, 0x19]);
export function assertSafe(p) {
  if (p.length !== FRAME || p[62] !== checksum(p)) throw new Error('Refused: malformed packet');
  const [cmd, sub] = p;
  const ok = READS.has(cmd) || WRITES.has(cmd)
    || (cmd === 0x04 && SETTINGS.has(sub))
    || (cmd === 0x08 && (sub === 1 || sub === 2))
    || (cmd === 0x94 && [0, 4, 5].includes(sub))
    || (cmd === 0x98 && sub <= 2);
  if (!ok) throw new Error(`Refused: command 0x${cmd.toString(16)} is not allowed`);
  if ((cmd === 0x98 || cmd === 0x94) && p[5] > MAX_TRAVEL_KEYS * 2) throw new Error('Refused: too many keys in one travel request');
  if (cmd === 0x10 && p[6] >= SLOTS) throw new Error('Refused: no such profile slot');
}
export const isWrite = p => WRITES.has(p[0]) || p[0] === 0x04;

/**
 * Turns a raw byte pipe {send, onReport, onClose, close} into a one-at-a-time request queue.
 * The browser (WebHID), the background program and the simulated keyboard all use this.
 */
export class Link {
  constructor(pipe, info = {}) {
    this.pipe = pipe;
    this.info = info;
    this.queue = Promise.resolve();
    this.waiter = null;
    this.listeners = new Set();
    this.closed = false;
    pipe.onReport(p => {
      if (this.waiter?.match(p)) {
        const w = this.waiter;
        this.waiter = null;
        w.resolve(p);
      } else for (const f of this.listeners) f(p);
    });
    pipe.onClose?.(() => {
      this.closed = true;
      this.waiter?.resolve(null);
      this.onclose?.();
    });
  }
  onStream(f) { this.listeners.add(f); return () => this.listeners.delete(f); }
  run(job) {
    const result = this.queue.then(job, job);
    this.queue = result.catch(() => {});
    return result;
  }
  /** `keyed` is for answers that start with the key asked about. A slow keyboard can answer a repeated
   *  question twice, and the second answer must not pass for the one to the next question. */
  transact(p, { timeout = 500, tries = 3, keyed = false } = {}) {
    assertSafe(p);
    return this.run(async () => {
      for (let t = 0; t < tries && !this.closed; t++) {
        let timer;
        const reply = new Promise(resolve => {
          timer = setTimeout(() => { this.waiter = null; resolve(null); }, timeout);
          this.waiter = { resolve, match: r => matches(p, r) && (!keyed || (r[6] === p[6] && r[7] === p[7])) };
        });
        await this.pipe.send(p);
        const r = await reply;
        clearTimeout(timer);
        if (r) return r;
      }
      throw new Error(this.closed ? 'The keyboard was disconnected' : `The keyboard did not answer command 0x${p[0].toString(16)}`);
    });
  }
  /** Live lighting is not acknowledged, so it is sent without waiting for an answer. */
  post(packets) {
    packets.forEach(assertSafe);
    return this.run(async () => { for (const p of packets) await this.pipe.send(p); });
  }
  close() { this.closed = true; return this.pipe.close(); }
}
function matches(q, r) {
  if (r[0] !== q[0] || r[3] !== q[3] || r[4] !== q[4]) return false;
  // Travel reports also arrive unasked; ours is the one listing exactly the keys we asked for.
  if (q[0] === 0x98 && q[1] === 1) {
    if (r[1] !== 1 || r[5] !== q[5] * 3) return false;
    for (let i = 0; i < q[5]; i += 2) if (r[6 + i * 3] !== q[6 + i] || r[7 + i * 3] !== q[7 + i]) return false;
  }
  if (q[0] === 0x94 && r[1] !== q[1]) return false;
  return true;
}

export const ADV = { TGL: 1, MT: 2, DKS: 3, SOCD: 4, MPT: 5, END: 6 };
const ADV_NAME = Object.fromEntries(Object.entries(ADV).map(([k, v]) => [v, k]));

export class Keyboard {
  constructor(link) {
    this.link = link;
    this.unit = 0.01; // mm per step, read from the keyboard
    // Two hardware write-ups disagree about which Rapid Trigger distance comes first.
    // The keyboard check in Settings measures it; until then the order proven by a
    // read-back against AULA's own screen is used.
    this.pressFirst = true;
  }
  async ask(cmd, sub, data, opt) {
    const r = await this.link.transact(frame(cmd, sub, data, opt), opt);
    return r.slice(6, 62);
  }
  steps(mm) { return Math.round(mm / this.unit); }
  mm(steps) { return +(steps * this.unit).toFixed(3); }

  async identify() {
    const id = [...(await this.ask(0x82, 1)).slice(0, 6)].map(b => b.toString(16).padStart(2, '0')).join('');
    const fw = await this.ask(0x82, 2);
    const rt = (await this.ask(0x82, 6))[0];
    const ap = (await this.ask(0x82, 8))[0];
    const bits = (await this.ask(0x82, 4))[1];
    this.unit = (ap || rt || 10) / 1000;
    this.model = modelName(id);
    this.identity = {
      id, model: this.model ?? 'Unknown keyboard', supported: !!this.model,
      firmware: (fw[1] << 8 | fw[0]).toString(16).padStart(4, '0'), unit: this.unit,
      advanced: Object.keys(ADV).filter((_, i) => bits & (1 << i)),
    };
    return this.identity;
  }

  async getSlot() { return (await this.ask(0x90, 0, [0]))[0]; }
  async setSlot(i) { await this.ask(0x10, 0, [i]); }

  async records(cmd, sub, positions, perPacket, size, decode) {
    const out = {};
    for (const part of chunk(positions, perPacket)) {
      const d = await this.ask(cmd, sub, part.flatMap(u16), { keyed: true });
      part.forEach((p, i) => {
        const r = d.slice(i * size, i * size + size);
        if (rd16(r, 0) !== p) throw new Error('The keyboard answered for a different key');
        out[p] = decode(r);
      });
    }
    return out;
  }
  async writeRecords(cmd, sub, records, perPacket) {
    for (const part of chunk(records, perPacket)) await this.ask(cmd, sub, part.flat(), { timeout: 1000 });
  }

  async getName(slot) {
    const d = await this.ask(0x9a, slot, []);
    return d[0] > 0 && d[0] <= 55 ? new TextDecoder().decode(d.slice(1, 1 + d[0])).replace(/[\0\ufffd]/g, '').trim() : '';
  }
  // Calibration: hold it in "learning" by repeating start about once a second, press every key
  // fully, then stop. The keyboard replaces its stored ranges, and that cannot be undone.
  startCalibration() { return this.ask(0x94, 0); }
  async stopCalibration() { for (let i = 0; i < 3; i++) await this.ask(0x94, 4); }
  /** Raw sensor range per key. A key that was never pressed fully has a small span. */
  getRanges(ps = POSITIONS) { return this.records(0x94, 5, ps, 9, 6, r => ({ low: rd16(r, 2), high: rd16(r, 4) })); }

  getTypes(ps = POSITIONS) { return this.records(0x95, 0, ps, 18, 3, r => r[2]); }
  getActuation(ps = POSITIONS) { return this.records(0x93, 0, ps, 11, 5, r => this.mm(rd16(r, 2))); }
  setActuation(map) { return this.writeRecords(0x13, 0, Object.entries(map).map(([p, mm]) => [...u16(+p), ...u16(this.steps(mm)), 1]), 11); }
  getRapid(ps = POSITIONS) {
    return this.records(0x99, 0, ps, 6, 8, r => {
      const [a, b] = [this.mm(rd16(r, 3)), this.mm(rd16(r, 5))];
      return { on: r[2] === 1, press: this.pressFirst ? a : b, release: this.pressFirst ? b : a };
    });
  }
  setRapid(map) {
    return this.writeRecords(0x19, 0, Object.entries(map).map(([p, v]) => {
      const pair = this.pressFirst ? [v.press, v.release] : [v.release, v.press];
      return [...u16(+p), +v.on, ...pair.flatMap(mm => u16(Math.max(1, this.steps(mm)))), 1];
    }), 6);
  }
  getDeadzones(ps = POSITIONS) { return this.records(0x96, 0, ps, 6, 8, r => ({ top: this.mm(rd16(r, 2)), bottom: this.mm(rd16(r, 4)), on: r[7] === 1 })); }
  setDeadzones(map) {
    return this.writeRecords(0x16, 0, Object.entries(map).map(([p, v]) => [...u16(+p), ...u16(this.steps(v.top)), ...u16(this.steps(v.bottom)), 1, +v.on]), 6);
  }
  getKeymap(layer, ps = POSITIONS) { return this.records(0x83, layer, ps, 9, 6, r => rd32(r, 2)); }
  setKeymap(layer, map) { return this.writeRecords(0x03, layer, Object.entries(map).map(([p, v]) => [...u16(+p), ...u32(v)]), 9); }

  async getLight(sub) {
    const d = await this.ask(0x84, sub);
    return { mode: d[0], rainbow: d[1] === 7, rgb: [d[2], d[3], d[4]], brightness: d[5], speed: d[6] };
  }
  async setLight(sub, l) {
    // The light bar declares 4 bytes when multicoloured, exactly as AULA's driver does.
    await this.ask(0x04, sub, [l.mode, l.rainbow ? 7 : 0, ...l.rgb, l.brightness, l.speed], { len: sub === 6 && l.rainbow ? 4 : 7 });
  }
  getColors(ps = POSITIONS) { return this.records(0x86, 0, ps, 11, 5, r => '#' + [r[2], r[3], r[4]].map(v => v.toString(16).padStart(2, '0')).join('')); }
  async setColors(map) {
    const parts = chunk(Object.entries(map), 11);
    for (const [index, part] of parts.entries())
      await this.ask(0x06, 0, part.flatMap(([p, hex]) => [...u16(+p), ...rgb(hex)]), { total: parts.length, index, timeout: 1000 });
  }
  async liveColors(map) { await this.link.post(liveFrames(map)); }
  async endLive() { await this.link.post([frame(0x08, 2, [0, 0, 0])]); }

  async getSetting(sub) { return (await this.ask(0x84, sub, [0]))[0]; }
  async setSetting(sub, v) { await this.ask(0x04, sub, [v]); }
  async getSettings() {
    return {
      polling: POLLING_HZ[await this.getSetting(0x17)] ?? 1000, mac: !!(await this.getSetting(0x11)), winLock: !!(await this.getSetting(0x15)),
      sleep: await this.getSetting(0x13), debounce: !!(await this.getSetting(0x18)), autoCalibrate: !!(await this.getSetting(0x19)),
    };
  }
  /** The keyboard drops off USB for about 1.5 s after this and does not answer. */
  async setPolling(hz) { await this.link.post([frame(0x04, 0x17, [POLLING[hz]])]); }

  /** Current travel for up to nine keys: {position: {mm, pressed}}. */
  async travel(ps) {
    const d = await this.ask(0x98, 1, ps.flatMap(u16), { timeout: 120, tries: 2 });
    return Object.fromEntries(ps.map((p, i) => [p, { mm: this.mm(rd16(d, i * 6 + 2)), pressed: !!(d[i * 6 + 4] & 0x80) }]));
  }
  startTravel() { return this.ask(0x98, 0); }
  stopTravel() { return this.ask(0x98, 2); }

  async getAdvanced() {
    const r = await this.link.transact(frame(0x92, 0));
    const list = [];
    const seen = new Set();
    for (let i = 0; i < r[5]; i += 2) {
      const p = rd16(r, 6 + i);
      if (seen.has(p)) continue;
      const a = decodeAdvanced(await this.link.transact(frame(0x92, 0, u16(p))), this.unit);
      a.keys.forEach(k => seen.add(k));
      list.push(a);
    }
    return list;
  }
  async setAdvanced(a) { await this.link.transact(encodeAdvanced(a, this.unit), { timeout: 1000 }); }
  async clearAdvanced(a) { for (const p of a.keys) await this.ask(0x12, 0, [...u16(p), 0], { timeout: 1000 }); }

  /** Replaces every macro on the keyboard. The keyboard cannot send them back, so the PC keeps the originals. */
  async setMacros(macros) {
    const parts = chunk(macroBlob(macros), 56);
    for (const [index, part] of parts.entries()) await this.ask(0x05, 0, part, { total: parts.length, index, timeout: 1000 });
  }

  /** Everything stored in the active slot. */
  async readSlot() {
    return {
      types: await this.getTypes(), actuation: await this.getActuation(), rapid: await this.getRapid(), deadzones: await this.getDeadzones(),
      keymap: [await this.getKeymap(0), await this.getKeymap(1), await this.getKeymap(2)],
      advanced: await this.getAdvanced(), light: await this.getLight(1), side: await this.getLight(6), colors: await this.getColors(),
    };
  }
  async backup() {
    const active = await this.getSlot();
    const slots = [];
    try {
      for (let i = 0; i < SLOTS; i++) { await this.setSlot(i); slots.push(await this.readSlot()); }
    } finally { await this.setSlot(active); }
    return { format: 'mewtility-backup', version: 1, identity: this.identity, active, settings: await this.getSettings(), slots };
  }
  /** Writes only what differs, then reads everything back. Returns how many values changed. */
  async writeSlot(slot, want) {
    if (!this.identity?.supported) throw new Error('This keyboard model is not recognised, so nothing will be written to it');
    if ((await this.getSlot()) !== slot) await this.setSlot(slot);
    const have = await this.readSlot();
    const d = diffSlot(have, want);
    // A key can hold only one advanced binding, so old ones go first.
    for (const a of d.removed) await this.clearAdvanced(a);
    for (const layer of [0, 1, 2]) if (size(d.keymap[layer])) await this.setKeymap(layer, d.keymap[layer]);
    if (size(d.actuation)) await this.setActuation(d.actuation);
    if (size(d.rapid)) await this.setRapid(d.rapid);
    if (size(d.deadzones)) await this.setDeadzones(d.deadzones);
    for (const a of d.added) await this.setAdvanced(a);
    if (size(d.colors)) await this.setColors(d.colors);
    if (d.light) await this.setLight(1, d.light);
    if (d.side) await this.setLight(6, d.side);
    if (d.count) {
      const left = diffSlot(await this.readSlot(), want);
      if (left.count) throw new Error(`${left.count} of ${d.count} changes did not stick: ${left.what.join(', ')}`);
    }
    return d.count;
  }
}
const size = o => Object.keys(o).length;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sortedKeys = o => Array.isArray(o) ? o.map(sortedKeys) : o && typeof o === 'object' ? Object.fromEntries(Object.keys(o).sort().map(k => [k, sortedKeys(o[k])])) : o;

export function diffSlot(have, want) {
  const pick = (a, b) => Object.fromEntries(Object.entries(b ?? {}).filter(([k, v]) => !same(sortedKeys(a[k]), sortedKeys(v))));
  // The keyboard keeps its previous colour when a light is set to rainbow, so that is not a difference.
  const light = (a, b) => b && !same(sortedKeys(b.rainbow ? { ...a, rgb: 0 } : a), sortedKeys(b.rainbow ? { ...b, rgb: 0 } : b)) ? b : null;
  const canon = a => JSON.stringify(sortedKeys(a));
  const now = new Set(have.advanced.map(canon));
  const next = new Set((want.advanced ?? have.advanced).map(canon));
  const d = {
    actuation: pick(have.actuation, want.actuation), rapid: pick(have.rapid, want.rapid), deadzones: pick(have.deadzones, want.deadzones),
    keymap: [0, 1, 2].map(i => pick(have.keymap[i], want.keymap?.[i])), colors: pick(have.colors, want.colors),
    light: light(have.light, want.light), side: light(have.side, want.side),
    removed: have.advanced.filter(a => !next.has(canon(a))), added: (want.advanced ?? []).filter(a => !now.has(canon(a))),
  };
  const parts = {
    'actuation points': size(d.actuation), 'rapid trigger': size(d.rapid), 'dead zones': size(d.deadzones), 'key functions': d.keymap.reduce((n, m) => n + size(m), 0),
    colours: size(d.colors), lighting: +!!d.light + +!!d.side, 'advanced keys': d.removed.length + d.added.length,
  };
  d.count = Object.values(parts).reduce((a, b) => a + b, 0);
  d.what = Object.keys(parts).filter(k => parts[k]);
  return d;
}

export const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

/** Live colours travel as groups [r, g, b, count, ...positions], at most 32 groups per frame. */
export function liveFrames(map) {
  const groups = new Map();
  for (const [p, c] of Object.entries(map)) {
    const key = (c[0] << 16) | (c[1] << 8) | c[2];
    if (!groups.has(key)) groups.set(key, { c: [...c], keys: [] });
    groups.get(key).keys.push(+p);
  }
  const list = [...groups.values()];
  const dark = g => g.c[0] + g.c[1] + g.c[2] === 0;
  while (list.length > 32) {
    // Merge the two closest colours, weighted by key count. Unlit keys never brighten.
    let best = Infinity, a = 0, b = 1;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      if (dark(list[i]) || dark(list[j])) continue;
      const [x, y] = [list[i], list[j]];
      const n = x.keys.length * y.keys.length / (x.keys.length + y.keys.length);
      const cost = n * ((x.c[0] - y.c[0]) ** 2 + (x.c[1] - y.c[1]) ** 2 + (x.c[2] - y.c[2]) ** 2);
      if (cost < best) [best, a, b] = [cost, i, j];
    }
    const [x, y] = [list[a], list[b]];
    const n = x.keys.length + y.keys.length;
    x.c = x.c.map((v, i) => (v * x.keys.length + y.c[i] * y.keys.length) / n);
    x.keys.push(...y.keys);
    list.splice(b, 1);
  }
  const parts = chunk(list.flatMap(g => [...g.c.map(Math.round), g.keys.length, ...g.keys]), 56);
  return parts.map((data, index) => frame(0x08, 1, data, { total: parts.length, index }));
}

export function encodeAdvanced(a, unit = 0.01) {
  const s = mm => u16(Math.round(mm / unit));
  const data = {
    TGL: () => [...u16(a.keys[0]), ...u32(a.action), ...u16(a.delay)],
    MT: () => [...u16(a.keys[0]), ...u32(a.hold), ...u32(a.tap), ...u16(a.delay)],
    DKS: () => [...u16(a.keys[0]), ...a.depths.flatMap(s), ...a.actions.flatMap(x => [...u32(x.key), ...x.steps])],
    SOCD: () => [2, ...u16(a.keys[0]), ...u16(a.keys[1]), a.mode],
    MPT: () => [...u16(a.keys[0]), a.points.length, ...a.points.flatMap(x => [...u32(x.key), ...s(x.mm)])],
    END: () => [...u16(a.keys[0]), ...u32(a.action)],
  }[a.type]();
  return frame(0x12, 0, data, { type: ADV[a.type] });
}
export function decodeAdvanced(r, unit = 0.01) {
  const type = ADV_NAME[r[2]];
  const d = r.slice(6);
  const mm = i => +(rd16(d, i) * unit).toFixed(3);
  switch (type) {
    case 'TGL': return { type, keys: [rd16(d, 0)], action: rd32(d, 2), delay: rd16(d, 6) };
    case 'MT': return { type, keys: [rd16(d, 0)], hold: rd32(d, 2), tap: rd32(d, 6), delay: rd16(d, 10) };
    case 'DKS': return {
      type, keys: [rd16(d, 0)], depths: [2, 4, 6, 8].map(mm),
      actions: [10, 18, 26, 34].map(i => ({ key: rd32(d, i), steps: [...d.slice(i + 4, i + 8)] })),
    };
    case 'SOCD': return { type, keys: [rd16(d, 1), rd16(d, 3)], mode: d[5] };
    case 'MPT': return { type, keys: [rd16(d, 0)], points: Array.from({ length: d[2] }, (_, i) => ({ key: rd32(d, 3 + i * 6), mm: mm(7 + i * 6) })) };
    case 'END': return { type, keys: [rd16(d, 0)], action: rd32(d, 2) };
    default: throw new Error(`Unknown advanced key type ${r[2]} on the keyboard. Nothing was changed.`);
  }
}

/** Macro steps: {key: HID usage | modifier bit | mouse button, kind: 'key'|'mod'|'mouse', up, delay}. */
export function macroBlob(macros) {
  const KIND = { key: 0x00, mod: 0x10, mouse: 0x20 };
  const bodies = macros.map(m => {
    const name = [...new TextEncoder().encode(m.name)].slice(0, 32);
    if (m.steps.length > 150) throw new Error(`"${m.name}" has more than 150 steps`);
    return [name.length, ...name, ...m.steps.flatMap(s => {
      const t = Math.min(0xfffff, Math.max(0, Math.round(s.delay)));
      return [KIND[s.kind] | (s.up ? 0x80 : 0) | (t >> 16), (t >> 8) & 255, t & 255, s.key];
    })];
  });
  let at = bodies.length * 4;
  const table = bodies.flatMap(b => { const e = [at & 255, at >> 8, b.length & 255, b.length >> 8]; at += b.length; return e; });
  return [...table, ...bodies.flat()];
}
export const macroAction = (index, mode = 1, count = 1) => ((3 << 24) | (mode << 16) | (count << 8) | index) >>> 0;
