// A profile holds everything the interface edits. toSlot() turns it into what the keyboard
// stores; features the keyboard lacks (effects, Rappy Snappy, gamepad) stay on the PC.
import { KEYS, POSITIONS } from './layout.js';
import { DEFAULT_KEYMAP, NONE } from './keycodes.js';
import { PRESETS } from './presets.js';
import { rapidDeadzone, deadzoneCap } from './keylogic.js';
import { switchTravel } from './protocol.js';
import { baseEffect, BASES, LAYERS } from './effects.js';
import { PAD_INPUTS } from './gamepad.js';

const each = f => Object.fromEntries(POSITIONS.map(p => [p, f(p)]));
export const presetColors = name => Object.fromEntries(KEYS.map((k, i) => [k.pos, PRESETS[name][i]]));
export const clone = o => structuredClone(o);
export const newId = () => Math.random().toString(36).slice(2, 10);

export function newProfile(name = 'New Profile', over = {}) {
  return {
    id: newId(), name, icon: 'keyboard', color: '#0000ff',
    actuation: each(() => 1.6), rapid: each(() => ({ on: false, press: 0.4, release: 0.4 })), split: false, continuous: false,
    deadzones: each(() => ({ top: 0.1, bottom: 0.1, on: false })),
    keymap: DEFAULT_KEYMAP.map(m => ({ ...m })), advanced: [],
    lighting: {
      engine: 'effects', brightness: 1, colors: presetColors('Rainbow'), base: baseEffect('Static'), fx: [],
      onboard: { mode: 3, rainbow: true, rgb: [255, 255, 255], brightness: 20, speed: 2 },
      side: { mode: 3, rainbow: false, rgb: [255, 255, 255], brightness: 4, speed: 2 },
    },
    tachyon: false,
    gamepad: { on: false, bind: {}, keyboardKeys: true, override: false, curve: [[0, 0], [1, 1]], start: 0.1, full: 2.7, square: false, snappy: true },
    links: [],
    ...over,
  };
}
export const starterProfiles = () => [
  newProfile('Typing Profile'),
  newProfile('Rapid Profile', {
    icon: 'bolt', color: '#ff2b4e', actuation: each(() => 0.8), rapid: each(() => ({ on: true, press: 0.3, release: 0.3 })), continuous: true,
  }),
  newProfile('Racing Profile', { icon: 'gamepad', color: '#00ff87' }),
];

export function travelOf(types, p) { return switchTravel(types?.[p]); }

/** @param deeper true once the keyboard check has shown that the firmware can compare depth itself (SOCD mode 2) */
export function toSlot(p, types, { deeper = false } = {}) {
  const g = p.gamepad;
  const mute = g.on && (g.override || !g.keyboardKeys);
  const main = Object.fromEntries(Object.entries(p.keymap[0]).map(([k, v]) => [k, mute && g.bind[k] ? NONE : v]));
  const L = p.lighting;
  const light = L.engine === 'onboard' ? L.onboard : { mode: 19, rainbow: false, rgb: [255, 255, 255], brightness: Math.round(L.brightness * 20), speed: 2 };
  const lamp = l => (p.tachyon ? { ...l, mode: 0 } : l);
  return {
    actuation: each(k => Math.min(p.actuation[k], travelOf(types, k))),
    rapid: each(k => ({ ...p.rapid[k], release: p.split ? p.rapid[k].release : p.rapid[k].press })),
    deadzones: each(k => rapidDeadzone(p.deadzones[k], p.actuation[k], p.rapid[k], p.continuous, travelOf(types, k))),
    keymap: [main, p.keymap[1], p.keymap[2]],
    advanced: p.advanced.map(({ id, ...a }) => (a.type === 'RS' ? { type: 'SOCD', keys: a.keys, mode: deeper ? 2 : 0 } : a)),
    light: lamp(light), side: lamp(L.side), colors: { ...L.colors },
  };
}

/** Builds a profile from what is on the keyboard, keeping PC-only parts of `old`. */
export function fromSlot(s, old) {
  const p = clone(old);
  p.actuation = { ...s.actuation };
  p.rapid = clone(s.rapid);
  p.split = Object.values(s.rapid).some(r => r.press !== r.release);
  const ended = k => s.deadzones[k].on && s.deadzones[k].top >= Math.min(s.actuation[k] - 0.02, deadzoneCap(travelOf(s.types, k)));
  const rapid = POSITIONS.filter(k => s.rapid[k].on);
  p.continuous = rapid.length ? !rapid.every(ended) : old.continuous;
  // A dead zone that this driver raised to end Rapid Trigger is not the user's own dead zone.
  p.deadzones = each(k => (s.rapid[k].on && !p.continuous ? old.deadzones[k] : { ...s.deadzones[k] }));
  p.keymap = s.keymap.map(m => ({ ...m }));
  // Rappy Snappy is stored as an SOCD pair, so recognise the pairs that were ours.
  const ours = a => a.type === 'SOCD' && (a.mode === 0 || a.mode === 2) && old.advanced.some(r => r.type === 'RS' && r.keys.every(k => a.keys.includes(k)));
  p.advanced = s.advanced.map(a => ({ ...(ours(a) ? { type: 'RS', keys: [...a.keys] } : clone(a)), id: newId() }));
  p.lighting.colors = { ...s.colors };
  if (old.tachyon && s.light.mode === 0) return p; // lights are off because of Tachyon Mode, so keep the real ones
  p.tachyon = false;
  p.lighting.side = clone(s.side);
  if (s.light.mode === 19) { p.lighting.engine = 'effects'; p.lighting.brightness = s.light.brightness / 20; }
  else { p.lighting.engine = 'onboard'; p.lighting.onboard = clone(s.light); }
  return p;
}
export const needsProgram = (p, { deeper = false } = {}) => {
  const out = [];
  if (p.lighting.engine === 'effects' && !p.tachyon && (p.lighting.base.type !== 'Static' || p.lighting.fx.length)) out.push('animated lighting');
  if (!deeper && p.advanced.some(a => a.type === 'RS')) out.push('Rappy Snappy');
  if (p.gamepad.on) out.push('the gamepad');
  return out;
};

/** Checks an imported profile and fills anything missing, so a bad file cannot reach the keyboard. */
export function readProfile(json) {
  const raw = typeof json === 'string' ? JSON.parse(json) : json;
  if (raw?.format !== 'mewtility-profile' || !raw.profile) throw new Error('That file is not a profile from this driver');
  const base = newProfile();
  const r = raw.profile;
  const num = (v, lo, hi, d) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
  const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : d);
  const light = (l, d, max) => ({ mode: num(l?.mode, 0, 19, d.mode) | 0, rainbow: !!l?.rainbow, rgb: d.rgb.map((v, i) => num(l?.rgb?.[i], 0, 255, v) | 0), brightness: num(l?.brightness, 0, max, d.brightness) | 0, speed: num(l?.speed, 0, 4, d.speed) | 0 });
  const p = {
    ...base, name: String(r.name ?? base.name).slice(0, 40), icon: String(r.icon ?? base.icon).slice(0, 20), color: hex(r.color, base.color),
    split: !!r.split, continuous: !!r.continuous, tachyon: !!r.tachyon, links: (Array.isArray(r.links) ? r.links : []).map(l => String(l).slice(0, 80)).slice(0, 10),
    actuation: each(k => num(r.actuation?.[k], 0.1, 4, 1.6)),
    rapid: each(k => ({ on: !!r.rapid?.[k]?.on, press: num(r.rapid?.[k]?.press, 0.01, 3, 0.4), release: num(r.rapid?.[k]?.release, 0.01, 3, 0.4) })),
    deadzones: each(k => ({ on: !!r.deadzones?.[k]?.on, top: num(r.deadzones?.[k]?.top, 0, 0.5, 0.1), bottom: num(r.deadzones?.[k]?.bottom, 0, 0.5, 0.1) })),
    keymap: base.keymap.map((m, i) => each(k => num(r.keymap?.[i]?.[k], 0, 0xffffffff, m[k]) >>> 0)),
    advanced: (Array.isArray(r.advanced) ? r.advanced : []).filter(validAdvanced).slice(0, 40).map(a => ({ ...a, id: newId() })),
    gamepad: readGamepad(r.gamepad, base.gamepad, num),
  };
  p.lighting = {
    engine: r.lighting?.engine === 'onboard' ? 'onboard' : 'effects', brightness: num(r.lighting?.brightness, 0, 1, 1),
    colors: each(k => hex(r.lighting?.colors?.[k], base.lighting.colors[k])),
    base: baseEffect(BASES.includes(r.lighting?.base?.type) ? r.lighting.base.type : 'Static', r.lighting?.base), fx: (Array.isArray(r.lighting?.fx) ? r.lighting.fx : []).filter(f => LAYERS.includes(f?.type)).slice(0, 8).map(f => baseEffect(f.type, f)),
    onboard: light(r.lighting?.onboard, base.lighting.onboard, 20), side: { ...light(r.lighting?.side, base.lighting.side, 4) },
  };
  return p;
}
function readGamepad(g, base, num) {
  const curve = (Array.isArray(g?.curve) ? g.curve : []).filter(c => Array.isArray(c)).map(([x, y]) => [num(x, 0, 1, 0), num(y, 0, 1, 0)]).slice(0, 8).sort((a, b) => a[0] - b[0]);
  return {
    on: !!g?.on, keyboardKeys: g?.keyboardKeys !== false, override: !!g?.override, square: !!g?.square, snappy: g?.snappy !== false,
    bind: Object.fromEntries(Object.entries(g?.bind ?? {}).filter(([k, v]) => POSITIONS.includes(+k) && PAD_INPUTS.includes(v))),
    curve: curve.length >= 2 ? curve : base.curve, start: num(g?.start, 0, 3, base.start), full: num(g?.full, 0.5, 4, base.full),
  };
}
export function validAdvanced(a) {
  const isKey = k => POSITIONS.includes(k);
  const isAct = v => Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
  const mm = v => Number.isFinite(v) && v >= 0.1 && v <= 4;
  const delay = v => Number.isInteger(v) && v >= 1 && v <= 65535;
  if (!a || !Array.isArray(a.keys) || !a.keys.every(isKey) || new Set(a.keys).size !== a.keys.length) return false;
  if (a.keys.length !== (a.type === 'SOCD' || a.type === 'RS' ? 2 : 1)) return false;
  switch (a.type) {
    case 'RS': return true;
    case 'SOCD': return [0, 1, 2, 3, 4].includes(a.mode);
    case 'MT': return isAct(a.hold) && isAct(a.tap) && delay(a.delay);
    case 'TGL': return isAct(a.action) && delay(a.delay);
    case 'END': return isAct(a.action);
    case 'DKS': return a.depths?.length === 4 && a.depths.every(mm) && a.depths[0] < a.depths[1] && a.depths[3] < a.depths[2]
      && a.actions?.length === 4 && a.actions.every(x => isAct(x.key) && x.steps?.length === 4 && x.steps.every(v => [0, 4, 6, 10, 12, 14].includes(v)));
    case 'MPT': return a.points?.length === 3 && a.points.every(x => isAct(x.key) && mm(x.mm)) && a.points[0].mm < a.points[1].mm && a.points[1].mm < a.points[2].mm;
    default: return false;
  }
}
